import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { authenticate, idempotencyKey } from './http-principal.js'
import type { KtIdentityClient } from './identity.js'
import type { PackageCatalog } from './package-catalog.js'
import type { ShareService } from './share-service.js'
import type { UploadService } from './upload-service.js'

const id = /^[A-Za-z0-9_-]{1,128}$/
const uploadSchema = z
  .object({
    expectedArchiveSha256: z.string().regex(/^[a-f0-9]{64}$/),
    expectedCompressedBytes: z.number().int().positive().max(40 * 1024 * 1024)
  })
  .strict()

export function registerPackageRoutes(
  app: Hono,
  uploads: UploadService,
  catalog: PackageCatalog,
  shares: ShareService,
  identity: KtIdentityClient
): void {
  app.post('/v1/skill-packages/uploads', async (context) => {
    const principal = await authenticate(context, identity, true)
    const body = uploadSchema.parse(await context.req.json())
    const upload = await uploads.create(
      principal,
      body.expectedArchiveSha256,
      body.expectedCompressedBytes,
      idempotencyKey(context.req.header('idempotency-key'))
    )
    return context.json({ upload }, 201)
  })

  app.post(
    '/v1/upload-contents/:id',
    bodyLimit({
      maxSize: 41 * 1024 * 1024,
      onError: (context) => context.json({ code: 'skill_package_compressed_size_limit' }, 413)
    }),
    async (context) => {
      const principal = await authenticate(context, identity, true)
      const form = await context.req.parseBody()
      const file = form.file
      const secret = form.upload_token
      if (!(file instanceof File) || typeof secret !== 'string') {
        return context.json({ code: 'invalid_upload' }, 400)
      }
      await uploads.receive(principal, context.req.param('id'), secret, Buffer.from(await file.arrayBuffer()))
      return context.body(null, 204)
    }
  )

  app.post('/v1/skill-packages/uploads/:id/finalize', async (context) => {
    const principal = await authenticate(context, identity, true)
    const body = z
      .object({ releaseNotes: z.string().max(10_000).optional() })
      .strict()
      .parse(await context.req.json().catch(() => ({})))
    const account = await identity.account(principal.bearer)
    const version = await uploads.finalize(
      principal,
      context.req.param('id'),
      body.releaseNotes ?? '',
      account.displayName
    )
    return context.json({ version }, 201)
  })

  app.get('/v1/skill-packages/by-name/:name', async (context) => {
    const principal = await authenticate(context, identity, false)
    return context.json({
      package: { id: await catalog.findId(principal, 'skill', context.req.param('name')) }
    })
  })

  app.get('/v1/skill-packages/:id', async (context) => {
    const principal = await authenticate(context, identity, false)
    return context.json({ package: await catalog.details(principal, context.req.param('id'), 'skill') })
  })

  app.delete('/v1/skill-packages/:id', async (context) => {
    const principal = await authenticate(context, identity, true)
    await catalog.remove(principal, context.req.param('id'), 'skill')
    return context.body(null, 204)
  })

  app.post('/v1/skill-packages/:id/shares', async (context) => {
    const principal = await authenticate(context, identity, true)
    const body = z
      .object({ pinnedVersionId: z.string().regex(id).optional() })
      .strict()
      .parse(await context.req.json().catch(() => ({})))
    const share = await shares.create(
      principal,
      context.req.param('id'),
      'skill',
      body.pinnedVersionId,
      idempotencyKey(context.req.header('idempotency-key'))
    )
    return context.json({ share }, 201)
  })

  app.post('/v1/skill-packages/:id/versions/:versionId/download-grants', async (context) => {
    const principal = await authenticate(context, identity, true)
    return context.json(
      await shares.grantOwnedVersion(
        principal,
        context.req.param('id'),
        context.req.param('versionId')
      )
    )
  })

  app.get('/v1/skill-shares', async (context) => {
    const principal = await authenticate(context, identity, false)
    return context.json({ shares: await shares.list(principal, 'skill') })
  })

  app.delete('/v1/skill-shares/:id', async (context) => {
    const principal = await authenticate(context, identity, true)
    return (await shares.revoke(principal, context.req.param('id')))
      ? context.body(null, 204)
      : context.json({ code: 'share_not_found' }, 404)
  })

  app.get('/v1/bot-packages/by-name/:name', async (context) => {
    const principal = await authenticate(context, identity, false)
    return context.json({
      package: { id: await catalog.findId(principal, 'bot', context.req.param('name')) }
    })
  })

  app.post('/v1/bot-packages/:id/shares', async (context) => {
    const principal = await authenticate(context, identity, true)
    const body = z
      .object({
        mode: z.literal('canonical').optional(),
        pinnedVersionId: z.string().regex(id)
      })
      .strict()
      .parse(await context.req.json())
    const share = await shares.create(
      principal,
      context.req.param('id'),
      'bot',
      body.pinnedVersionId,
      idempotencyKey(context.req.header('idempotency-key'))
    )
    return context.json({ share }, 201)
  })

  app.get('/v1/bot-shares', async (context) => {
    const principal = await authenticate(context, identity, false)
    return context.json({ shares: await shares.list(principal, 'bot') })
  })

  app.patch('/v1/bot-shares/:id', async (context) => {
    const principal = await authenticate(context, identity, true)
    const body = z
      .object({ pinnedVersionId: z.string().regex(id), expectedVersionId: z.string().regex(id) })
      .strict()
      .parse(await context.req.json())
    idempotencyKey(context.req.header('idempotency-key'))
    const result = await shares.repoint(
      principal,
      context.req.param('id'),
      body.expectedVersionId,
      body.pinnedVersionId
    )
    if (result === null) return context.json({ code: 'share_not_found' }, 404)
    if (result === 'moved') return context.json({ code: 'share_moved' }, 409)
    return context.json({ share: result })
  })

  app.delete('/v1/bot-shares/:id', async (context) => {
    const principal = await authenticate(context, identity, true)
    return (await shares.revoke(principal, context.req.param('id')))
      ? context.body(null, 204)
      : context.json({ code: 'share_not_found' }, 404)
  })
}
