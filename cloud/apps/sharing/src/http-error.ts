import { ZodError } from 'zod'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { IdentityError } from './identity.js'
import { ObjectStoreError } from './object-store.js'

export class HttpError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string
  ) {
    super(code)
    this.name = 'HttpError'
  }
}

export function errorResponse(error: unknown): { status: ContentfulStatusCode; body: { code: string } } {
  if (error instanceof HttpError || error instanceof IdentityError || error instanceof ObjectStoreError) {
    return { status: error.status, body: { code: error.code } }
  }
  if (error instanceof ZodError || error instanceof SyntaxError) {
    return { status: 400, body: { code: 'invalid_request' } }
  }
  return { status: 500, body: { code: 'internal' } }
}
