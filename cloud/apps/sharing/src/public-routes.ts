import { Hono } from 'hono'
import { z } from 'zod'
import { HttpError } from './http-error.js'
import { shareLandingPage } from './share-page.js'
import type { ShareService } from './share-service.js'

function resultVersion<T extends { version: unknown }>(result: T | null | 'moved'): T {
  if (result === null) throw new HttpError(404, 'share_not_found')
  if (result === 'moved') throw new HttpError(409, 'share_moved')
  return result
}

export function registerPublicRoutes(app: Hono, shares: ShareService): void {
  for (const kind of ['skill', 'bot'] as const) {
    const resource = kind === 'bot' ? 'bot-shares' : 'skill-shares'
    app.get(`/v1/${resource}/:id`, async (context) => {
      const version = resultVersion(
        await shares.publicVersion(context.req.param('id'), kind, context.req.query('versionId'))
      )
      const { kind: _kind, ...share } = version
      return context.json({ share })
    })
    app.post(`/v1/${resource}/:id/download-grants`, async (context) => {
      const body = z
        .object({
          versionId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(),
          installTarget: z.enum(['local', 'remote']).optional()
        })
        .strict()
        .parse(await context.req.json().catch(() => ({})))
      return context.json(resultVersion(await shares.grant(context.req.param('id'), kind, body.versionId)))
    })
    app.get(`/${kind === 'bot' ? 'bots' : 'skills'}/share/:id`, async (context) => {
      const shareId = context.req.param('id')
      const resolved = resultVersion(await shares.publicVersion(shareId, kind))
      const granted = resultVersion(await shares.grant(shareId, kind))
      return context.html(
        shareLandingPage({ ...resolved, id: shareId, downloadUrl: granted.grant.url })
      )
    })
  }

  app.get('/v1/download-contents/:id', async (context) => {
    const body = await shares.download(context.req.param('id'))
    return context.body(new Uint8Array(body), 200, {
      'cache-control': 'no-store',
      'content-type': 'application/vnd.orca.skill+tar+gzip',
      'x-content-type-options': 'nosniff'
    })
  })
}
