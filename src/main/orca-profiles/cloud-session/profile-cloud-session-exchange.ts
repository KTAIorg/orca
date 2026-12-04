import type {
  OrcaCloudCapabilities,
  OrcaCloudOrgSummary,
  OrcaProfileCloudSummary
} from '../../../shared/orca-profiles/orca-profiles'

export type OrcaCloudSessionExchangeResponse = {
  provider?: 'kt-identity'
  accessToken: string
  refreshToken: string
  expiresAt: number
  refreshExpiresAt?: number
  deviceSessionId?: string
  cloud: OrcaProfileCloudSummary
  organizations?: OrcaCloudOrgSummary[]
  capabilities: OrcaCloudCapabilities
}
