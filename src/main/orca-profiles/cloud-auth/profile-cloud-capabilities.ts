import { cleanCloudServiceOrigin } from '../../../shared/network/cloud-service-url'
import type { OrcaCloudCapabilities } from '../../../shared/orca-profiles/orca-profiles'
import { ORCA_CLOUD_TEAM_SETTINGS } from '../../../shared/orca-profiles/orca-cloud-team-policy'
import { orcaCloudTeamPolicySchema } from '../../../shared/orca-profiles/orca-cloud-team-policy-schema'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeCapabilities(
  value: unknown,
  previous?: OrcaCloudCapabilities
): OrcaCloudCapabilities {
  if (previous && value === undefined) {
    return previous
  }
  const record = isRecord(value) ? value : {}
  const rawFlags = record.flags
  const flags: Record<string, boolean> = {}
  let validFlags = false
  if (isRecord(rawFlags)) {
    validFlags = true
    for (const [key, flag] of Object.entries(rawFlags)) {
      if (typeof flag === 'boolean') {
        flags[key] = flag
      } else if (key === ORCA_CLOUD_TEAM_SETTINGS) {
        validFlags = false
      }
    }
  }
  const consoleOrigin =
    typeof record.consoleOrigin === 'string'
      ? cleanCloudServiceOrigin(record.consoleOrigin, false)
      : null
  const teamPolicy =
    flags[ORCA_CLOUD_TEAM_SETTINGS] === true
      ? orcaCloudTeamPolicySchema.safeParse(record.teamPolicy)
      : undefined
  const receivedAt = Date.now()
  const timestamp = record.refreshedAt
  const trusted = typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0
  return {
    flags,
    receivedAt:
      trusted && previous?.refreshedAtSource === 'server' && previous.refreshedAt === timestamp
        ? previous.receivedAt
        : receivedAt,
    refreshedAt: trusted ? timestamp : receivedAt,
    refreshedAtSource:
      trusted && validFlags && teamPolicy?.success !== false ? 'server' : 'fallback',
    ...(consoleOrigin ? { consoleOrigin } : {}),
    ...(teamPolicy?.success ? { teamPolicy: teamPolicy.data } : {})
  }
}
