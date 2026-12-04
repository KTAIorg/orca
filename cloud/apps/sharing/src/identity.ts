import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { z } from 'zod'

const objectValue = z.record(z.string(), z.unknown()).catch({})

function recordOf(value: unknown): Record<string, unknown> {
  return objectValue.parse(value)
}

export type Principal = {
  accountId: string
  accountNo?: string
  workspaceId: string
  profileId: string
  bearer: string
}

export type IdentityOrganization = { workspaceId: string; workspaceName: string }

export class IdentityError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string
  ) {
    super(code)
    this.name = 'IdentityError'
  }
}

function bearerToken(header: string | undefined): string {
  const [scheme, ...rest] = header?.split(' ') ?? []
  if (scheme?.toLowerCase() !== 'bearer' || rest.join(' ').trim() === '') {
    throw new IdentityError(401, 'unauthorized')
  }
  return rest.join(' ').trim()
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export class KtIdentityClient {
  constructor(
    private readonly baseUrl: string,
    private readonly fetcher: typeof fetch = fetch
  ) {}

  private async request(path: string, init: { method?: 'GET' | 'POST'; token: string; body?: unknown }) {
    const response = await this.fetcher(new URL(path, `${this.baseUrl}/`), {
      method: init.method ?? 'GET',
      headers: {
        authorization: `Bearer ${init.token}`,
        accept: 'application/json',
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' })
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(5_000)
    }).catch(() => {
      throw new IdentityError(503, 'identity_unavailable')
    })
    if (response.status === 401 || response.status === 403) {
      throw new IdentityError(response.status, 'unauthorized')
    }
    if (!response.ok) throw new IdentityError(503, 'identity_unavailable')
    return response.json().catch(() => {
      throw new IdentityError(503, 'identity_unavailable')
    })
  }

  private async introspect(token: string): Promise<{
    accountId: string
    accountNo?: string
  }> {
    const value = recordOf(await this.request('/identity/v1/auth/introspect', { token }))
    const accountId = text(value.accountId)
    if (
      value.active !== true ||
      value.principalKind !== 'user' ||
      !accountId ||
      value.subject !== accountId
    ) {
      throw new IdentityError(401, 'unauthorized')
    }
    return { accountId, ...(text(value.accountNo) ? { accountNo: text(value.accountNo) } : {}) }
  }

  async authenticate(
    authorization: string | undefined,
    options: { profileId?: string; workspaceId?: string; requireShare?: boolean } = {}
  ): Promise<Principal> {
    const bearer = bearerToken(authorization)
    const account = await this.introspect(bearer)
    const workspaceId = options.workspaceId?.trim() ?? ''
    if (workspaceId === '*' || !/^[A-Za-z0-9_-]{0,128}$/.test(workspaceId)) {
      throw new IdentityError(400, 'invalid_workspace')
    }
    const profileId = `kt-identity:${account.accountId}`
    if (options.profileId && options.profileId !== profileId) {
      throw new IdentityError(403, 'profile_mismatch')
    }
    if (options.requireShare && !(await this.can(bearer, 'share', workspaceId))) {
      throw new IdentityError(403, 'sharing_not_allowed')
    }
    return { ...account, workspaceId, profileId, bearer }
  }

  async can(token: string, action: 'share' | 'relay', workspace = ''): Promise<boolean> {
    const result = recordOf(await this.request('/identity/v1/authz/can', {
      method: 'POST',
      token,
      body: { resource: 'orca', action, ...(workspace ? { workspace } : {}) }
    }))
    return result.allow === true
  }

  async account(token: string): Promise<{
    id: string
    accountNo: string
    displayName?: string
    email?: string
    organizations: IdentityOrganization[]
  }> {
    const response = recordOf(await this.request('/identity/v1/account/me', { token }))
    const account = recordOf(response.account)
    const profile = recordOf(response.profile)
    const organizations = new Map<string, IdentityOrganization>()
    if (Array.isArray(response.organizations)) {
      for (const candidate of response.organizations) {
        if (!candidate || typeof candidate !== 'object') continue
        const item = recordOf(candidate)
        if (
          (text(item.status) && text(item.status) !== 'active') ||
          (text(item.membershipStatus) && text(item.membershipStatus) !== 'active')
        ) {
          continue
        }
        const workspaceId = text(item.workspaceId)
        if (workspaceId) {
          organizations.set(workspaceId, {
            workspaceId,
            workspaceName: text(item.workspaceName) ?? workspaceId
          })
        }
      }
    }
    const id = text(account.id)
    const accountNo = text(account.accountNo)
    if (!id || !accountNo) throw new IdentityError(503, 'identity_unavailable')
    return {
      id,
      accountNo,
      ...(text(profile.displayName) ?? text(account.displayName)
        ? { displayName: text(profile.displayName) ?? text(account.displayName) }
        : {}),
      ...(text(profile.email) ? { email: text(profile.email) } : {}),
      organizations: [...organizations.values()]
    }
  }
}
