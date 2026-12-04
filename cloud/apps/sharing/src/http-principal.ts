import type { Context } from 'hono'
import { HttpError } from './http-error.js'
import type { KtIdentityClient, Principal } from './identity.js'

export const resourceId = /^[A-Za-z0-9_-]{1,128}$/

export function idempotencyKey(value: string | undefined): string {
  if (!value || !resourceId.test(value)) throw new HttpError(400, 'invalid_idempotency_key')
  return value
}

export function authenticate(
  context: Context,
  identity: KtIdentityClient,
  requireShare: boolean
): Promise<Principal> {
  return identity.authenticate(context.req.header('authorization'), {
    ...(context.req.header('x-orca-profile-id')
      ? { profileId: context.req.header('x-orca-profile-id') }
      : {}),
    ...(context.req.header('x-orca-workspace-id') !== undefined
      ? { workspaceId: context.req.header('x-orca-workspace-id') }
      : {}),
    requireShare
  })
}
