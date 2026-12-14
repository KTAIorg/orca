import type { CloudSessionServerReply } from '../cloud-session/profile-cloud-session-owner'
import { collectAuthorizedDesktopReport } from './desktop-client-report'
import type {
  OrcaCloudCapabilities,
  OrcaCloudOrgSummary,
  OrcaProfileCloudSummary
} from '../../../shared/orca-profiles/orca-profiles'
import { normalizeCapabilities } from './profile-cloud-capabilities'
import { OrcaCloudRequestError } from './orca-cloud-request-error'
import {
  refreshKtIdentityCapabilities,
  refreshKtIdentitySession,
  revokeKtIdentitySession,
  selectKtIdentityOrganization
} from '../kt-identity/kt-identity-session'
import { createKtIdentityProfile } from '../kt-identity/kt-identity-sign-in'
import type { OrcaCloudAuthConfig } from './profile-cloud-auth-config'
import type { OrcaCloudAuthorizationCode } from './profile-cloud-pkce'
import type { OrcaCloudSession } from '../cloud-session/profile-cloud-session-store'
import type { OrcaCloudSessionExchangeResponse } from '../cloud-session/profile-cloud-session-exchange'
import { readWakeToken, wakeTokenRequest } from './profile-cloud-refresh-wake-token'
import { postJson } from './cloud-json-request'

type ExchangeCodeArgs = OrcaCloudAuthorizationCode & {
  localProfileId: string
  /** Asks for a wake token beside the session (the invite wake). */
  machineId?: string | null
}

type CreateCloudProfileArgs = {
  orgId?: string
  name?: string
}

type SelectOrgResponse = CloudSessionServerReply & { cloud: OrcaProfileCloudSummary }

export { OrcaCloudRequestError } from './orca-cloud-request-error'

function assertString(value: unknown, field: string): string {
  const trimmed = optionalString(value)
  if (!trimmed) {
    throw new Error(`invalid_orca_cloud_${field}`)
  }
  return trimmed
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

function assertNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`invalid_orca_cloud_${field}`)
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function normalizeOrganizations(value: unknown): OrcaCloudOrgSummary[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  const organizations: OrcaCloudOrgSummary[] = []
  for (const record of value) {
    if (!isRecord(record) || typeof record.orgId !== 'string' || typeof record.name !== 'string') {
      continue
    }
    const orgId = record.orgId.trim()
    const name = record.name.trim()
    if (!orgId || !name) {
      continue
    }
    organizations.push({
      orgId,
      name,
      role: typeof record.role === 'string' && record.role.trim() ? record.role.trim() : undefined
    })
  }
  return organizations
}

function normalizeCloudSummary(value: unknown): OrcaProfileCloudSummary {
  if (!value || typeof value !== 'object') {
    throw new Error('invalid_orca_cloud_profile')
  }
  const record = value as Record<string, unknown>
  return {
    cloudProfileId: assertString(record.cloudProfileId, 'profile_id'),
    userId: assertString(record.userId, 'user_id'),
    email: assertString(record.email, 'email'),
    displayName: optionalString(record.displayName),
    activeOrgId: optionalString(record.activeOrgId),
    activeOrgName: optionalString(record.activeOrgName),
    linkedAt:
      typeof record.linkedAt === 'number' && Number.isFinite(record.linkedAt)
        ? record.linkedAt
        : Date.now()
  }
}

function normalizeSessionResponse(
  value: unknown,
  previous?: OrcaCloudCapabilities
): OrcaCloudSessionExchangeResponse {
  if (!value || typeof value !== 'object') {
    throw new Error('invalid_orca_cloud_session')
  }
  const record = value as Record<string, unknown>
  const wakeToken = readWakeToken(record.wakeToken)
  return {
    ...(wakeToken ? { wakeToken } : {}),
    accessToken: assertString(record.accessToken, 'access_token'),
    refreshToken: assertString(record.refreshToken, 'refresh_token'),
    expiresAt: assertNumber(record.expiresAt, 'expires_at'),
    cloud: normalizeCloudSummary(record.cloud),
    organizations: normalizeOrganizations(record.organizations),
    capabilities: normalizeCapabilities(record.capabilities, previous)
  }
}

// Two attempts plus the replay delay must settle inside the server's 60s rotation grace.
const CLOUD_REFRESH_TIMEOUT_MS = 20_000

// Without an explicit rejection, a rotating credential may already be spent.
export function isAmbiguousCloudRequestFailure(error: unknown): boolean {
  return !(error instanceof OrcaCloudRequestError)
}

export async function exchangeOrcaCloudAuthCode(
  config: OrcaCloudAuthConfig,
  args: ExchangeCodeArgs
): Promise<OrcaCloudSessionExchangeResponse> {
  return normalizeSessionResponse(
    await postJson(config.sessionEndpoint, {
      code: args.code,
      codeVerifier: args.codeVerifier,
      nonce: args.nonce,
      redirectUri: args.redirectUri,
      state: args.state,
      localProfileId: args.localProfileId,
      ...wakeTokenRequest(args.machineId)
    })
  )
}

export async function refreshOrcaCloudCapabilities(
  config: OrcaCloudAuthConfig,
  session: OrcaCloudSession
): Promise<CloudSessionServerReply> {
  if (config.provider === 'kt-identity') {
    return refreshKtIdentityCapabilities(config, session)
  }
  const response = await postJson<{
    cloud?: unknown
    organizations?: unknown
    capabilities: unknown
  }>(config.capabilitiesEndpoint, {}, { accessToken: session.accessToken })
  return {
    cloud: response.cloud === undefined ? undefined : normalizeCloudSummary(response.cloud),
    organizations: normalizeOrganizations(response.organizations),
    capabilities: normalizeCapabilities(response.capabilities)
  }
}

export async function uploadDesktopReportAfterCapabilityRefresh(
  config: OrcaCloudAuthConfig,
  session: OrcaCloudSession,
  capabilities: OrcaCloudCapabilities
): Promise<void> {
  if (config.provider === 'kt-identity') {
    return
  }
  const reportHeaders = collectAuthorizedDesktopReport(capabilities, session.identity)
  if (reportHeaders) {
    await postJson(
      config.capabilitiesEndpoint,
      {},
      { accessToken: session.accessToken, reportHeaders }
    )
  }
}

/** `machineId` asks for a wake token beside the session (the invite wake). */
export async function refreshOrcaCloudSession(
  config: OrcaCloudAuthConfig,
  session: OrcaCloudSession,
  machineId?: string | null
): Promise<OrcaCloudSessionExchangeResponse> {
  if (config.provider === 'kt-identity') {
    return refreshKtIdentitySession(config, session)
  }
  return normalizeSessionResponse(
    await postJson(
      config.refreshEndpoint,
      { refreshToken: session.refreshToken, ...wakeTokenRequest(machineId) },
      { timeoutMs: CLOUD_REFRESH_TIMEOUT_MS }
    ),
    session.capabilities
  )
}

export async function createOrcaCloudProfile(
  config: OrcaCloudAuthConfig,
  session: OrcaCloudSession,
  args: CreateCloudProfileArgs,
  openBrowser?: (url: string) => Promise<void>
): Promise<OrcaCloudSessionExchangeResponse> {
  if (config.provider === 'kt-identity') {
    return createKtIdentityProfile(config, session, args, openBrowser)
  }
  return normalizeSessionResponse(
    await postJson(
      config.profileEndpoint,
      // The refresh token proves the long-lived sign-in, not just a short-lived access token.
      { orgId: args.orgId, name: args.name, refreshToken: session.refreshToken },
      { accessToken: session.accessToken }
    )
  )
}

export async function selectOrcaCloudOrg(
  config: OrcaCloudAuthConfig,
  session: OrcaCloudSession,
  orgId: string
): Promise<SelectOrgResponse> {
  if (config.provider === 'kt-identity') {
    return selectKtIdentityOrganization(config, session, orgId)
  }
  const response = await postJson<{
    cloud: unknown
    organizations?: unknown
    capabilities: unknown
  }>(config.orgEndpoint, { orgId }, { accessToken: session.accessToken })
  return {
    cloud: normalizeCloudSummary(response.cloud),
    organizations: normalizeOrganizations(response.organizations),
    capabilities: normalizeCapabilities(response.capabilities)
  }
}

export async function revokeOrcaCloudSession(
  config: OrcaCloudAuthConfig,
  session: OrcaCloudSession
): Promise<void> {
  if (session.provider !== config.provider) {
    return
  }
  if (config.provider === 'kt-identity') {
    return revokeKtIdentitySession(config, session)
  }
  await postJson(
    config.logoutEndpoint,
    { refreshToken: session.refreshToken },
    { accessToken: session.accessToken }
  )
}
