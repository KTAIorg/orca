import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import * as artifactContractNamespace from '../../../../src/shared/artifacts/artifacts.js'
import { publicArtifactHeaders, renderMarkdownArtifact } from './artifact-render.js'
import type { ArtifactService } from './artifact-service.js'
import { authenticate, idempotencyKey, resourceId } from './http-principal.js'
import type { KtIdentityClient } from './identity.js'
import { unwrapCommonjsNamespace } from './commonjs-namespace.js'

const { ARTIFACT_MAX_CONTENT_BYTES } = unwrapCommonjsNamespace(artifactContractNamespace)

const writeSchema = z
  .object({
    content: z.string().refine((value) => Buffer.byteLength(value, 'utf8') <= ARTIFACT_MAX_CONTENT_BYTES),
    contentType: z.enum(['text/html', 'text/markdown']),
    fileName: z.string().min(1).max(255),
    title: z.string().max(200).optional()
  })
  .strict()

export function registerArtifactRoutes(
  app: Hono,
  artifacts: ArtifactService,
  identity: KtIdentityClient
): void {
  app.post(
    '/v1/artifacts',
    bodyLimit({
      maxSize: 11 * 1024 * 1024,
      onError: (context) => context.json({ code: 'artifact_too_large' }, 413)
    }),
    async (context) => {
      const principal = await authenticate(context, identity, true)
      const body = writeSchema.parse(await context.req.json())
      const result = await artifacts.create(
        principal,
        body,
        idempotencyKey(context.req.header('idempotency-key'))
      )
      return context.json(result, 201)
    }
  )

  app.get('/v1/artifacts', async (context) => {
    const principal = await authenticate(context, identity, false)
    const cursor = context.req.query('cursor')
    if (cursor && !resourceId.test(cursor)) return context.json({ code: 'invalid_cursor' }, 400)
    return context.json(await artifacts.list(principal, cursor))
  })

  app.put('/v1/artifacts/:slug', async (context) => {
    const principal = await authenticate(context, identity, true)
    const slug = context.req.param('slug')
    if (!resourceId.test(slug)) return context.json({ code: 'artifact_not_found' }, 404)
    const body = writeSchema.parse(await context.req.json())
    return context.json(
      await artifacts.update(principal, slug, body, context.req.header('x-orca-edit-token'))
    )
  })

  app.delete('/v1/artifacts/:slug', async (context) => {
    const principal = await authenticate(context, identity, true)
    await artifacts.remove(
      principal,
      context.req.param('slug'),
      context.req.header('x-orca-edit-token')
    )
    return context.body(null, 204)
  })

  app.get('/a/:slug', async (context) => {
    const { record, body } = await artifacts.publicRead(context.req.param('slug'))
    return context.body(
      record.sourceContentType === 'text/markdown'
        ? renderMarkdownArtifact(body.toString('utf8'))
        : body.toString('utf8'),
      200,
      publicArtifactHeaders(record.sourceContentType)
    )
  })
}
