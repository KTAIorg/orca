import { createHash, timingSafeEqual } from 'node:crypto'
import { ClientIpRateLimiter, clientIpRateLimit } from '@orca-cloud/http-admission'
import { Hono, type Context } from 'hono'
import type { CloudDatabase } from '@orca-cloud/cloud-database/cloud-database'
import { ArtifactService } from './artifact-service.js'
import { registerArtifactRoutes } from './artifact-routes.js'
import type { SharingConfig } from './config.js'
import { errorResponse } from './http-error.js'
import { authenticate } from './http-principal.js'
import { KtIdentityClient } from './identity.js'
import { KtFileObjectStore, MemoryObjectStore, type ObjectStore } from './object-store.js'
import { PackageCatalog } from './package-catalog.js'
import { registerPackageRoutes } from './package-routes.js'
import { registerPublicRoutes } from './public-routes.js'
import { ShareService } from './share-service.js'
import { UploadService } from './upload-service.js'

export type SharingServerOptions = {
  database: CloudDatabase
  config: SharingConfig
  objects?: ObjectStore
  identity?: KtIdentityClient
  now?: () => number
}

function metricsTokenIsValid(header: string | undefined, expected: string): boolean {
  const token = header?.startsWith('Bearer ') ? header.slice(7) : ''
  const actual = createHash('sha256').update(token).digest()
  const wanted = createHash('sha256').update(expected).digest()
  return actual.length === wanted.length && timingSafeEqual(actual, wanted)
}

export function createSharingServer(options: SharingServerOptions) {
  const { config, database } = options
  const now = options.now ?? Date.now
  const identity = options.identity ?? new KtIdentityClient(config.identityBaseUrl)
  const objects =
    options.objects ??
    (config.storage === 'kt-file-api'
      ? new KtFileObjectStore(config.fileApiUrl, config.fileInternalToken!)
      : new MemoryObjectStore())
  const artifacts = new ArtifactService(database, objects, config.publicOrigin, now, config.uploadEncryptionKey)
  const catalog = new PackageCatalog(database)
  const uploads = new UploadService(database, objects, config.apiOrigin, now, config.uploadEncryptionKey)
  const shares = new ShareService(database, catalog, objects, config.publicOrigin, config.apiOrigin, now)
  const requests = new Map<string, number>()
  const app = new Hono()
  app.onError((error, context) => {
    console.warn(JSON.stringify({ event: 'orca_sharing_request_failed', error: error instanceof Error ? error.name : 'unknown' }))
    const response = errorResponse(error)
    return context.json(response.body, response.status)
  })
  app.use('*', async (context, next) => {
    context.header('cache-control', 'no-store')
    await next()
    const key = `${context.req.routePath}:${context.res.status}`
    requests.set(key, (requests.get(key) ?? 0) + 1)
  })
  const publicRateLimit = clientIpRateLimit(new ClientIpRateLimiter({ now, capacity: 120 }), {
    trustedProxyHops: config.trustedProxyHops
  })
  app.use('/a/*', publicRateLimit)
  app.use('/bots/share/*', publicRateLimit)
  app.use('/skills/share/*', publicRateLimit)
  app.use('/v1/download-contents/*', publicRateLimit)

  app.get('/health', (context) => context.json({ ok: true, service: 'sharing' }))
  app.get('/ready', async (context) => {
    try {
      await database.query('SELECT 1')
      await objects.ready()
      return context.json({ ok: true })
    } catch {
      return context.json({ error: 'dependency_unavailable' }, 503)
    }
  })
  app.get('/version', (context) => context.json({ service: 'sharing', version: config.version }))
  const metrics = (context: Context): Response => {
    context.header('cache-control', 'no-store')
    if (!config.metricsToken || !metricsTokenIsValid(context.req.header('authorization'), config.metricsToken)) {
      return context.json({ code: 'unauthorized' }, 401)
    }
    return context.body(metricsText(), 200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' })
  }
  const metricsApp = new Hono().get('/metrics', metrics)
  app.get('/metrics', metrics)
  app.get('/v1/desktop/auth/capabilities', async (context) => {
    const principal = await authenticate(context, identity, false)
    const [account, share, relay] = await Promise.all([
      identity.account(principal.bearer),
      identity.can(principal.bearer, 'share', principal.workspaceId),
      identity.can(principal.bearer, 'relay', principal.workspaceId)
    ])
    return context.json({
      organizations: account.organizations.map((organization) => ({
        orgId: organization.workspaceId,
        name: organization.workspaceName
      })),
      capabilities: {
        flags: {
          share,
          'share.create': share,
          'share.manage': share,
          'artifacts.share': share,
          'relay.use': relay && config.relayEnabled,
          team: account.organizations.length > 0,
          'team.member': account.organizations.length > 0,
          billing: false
        },
        refreshedAt: now(),
        consoleOrigin: config.identityBaseUrl
      }
    })
  })

  registerArtifactRoutes(app, artifacts, identity)
  registerPackageRoutes(app, uploads, catalog, shares, identity)
  registerPublicRoutes(app, shares)

  function metricsText(): string {
    const lines = [
      '# HELP orca_sharing_service_info Immutable service version.',
      '# TYPE orca_sharing_service_info gauge',
      `orca_sharing_service_info{service="sharing",version="${config.version.replaceAll('"', '')}"} 1`,
      '# HELP orca_sharing_http_requests_total HTTP requests by route template and status.',
      '# TYPE orca_sharing_http_requests_total counter'
    ]
    for (const [key, count] of requests) {
      const [route, code] = key.split(':')
      lines.push(`orca_sharing_http_requests_total{route="${route}",code="${code}"} ${count}`)
    }
    return `${lines.join('\n')}\n`
  }

  return { app, metricsApp, metricsText }
}
