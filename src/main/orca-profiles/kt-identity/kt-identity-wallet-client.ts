import {
  normalizeKtIdentityWallet,
  type KtIdentityWallet
} from '../../../shared/orca-profiles/kt-identity-wallet'
import { getJson } from '../cloud-auth/cloud-json-request'
import type { OrcaCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import type { OrcaCloudSession } from '../cloud-session/profile-cloud-session-store'

export async function readKtIdentityWallet(
  config: OrcaCloudAuthConfig,
  session: OrcaCloudSession
): Promise<KtIdentityWallet> {
  if (
    config.provider !== 'kt-identity' ||
    session.provider !== config.provider ||
    !config.newApiBaseUrl
  ) {
    throw new Error('invalid_kt_identity_wallet')
  }
  const endpoint = (path: string): string => new URL(path, `${config.newApiBaseUrl}/`).toString()
  const headers = { 'X-Kito-Token-Name': 'orca' }
  const [usage, summary] = await Promise.all([
    getJson(endpoint('/api/usage/account/'), { accessToken: session.accessToken, headers }),
    getJson(endpoint('/api/wallet/v1/summary'), { accessToken: session.accessToken, headers })
  ])
  return normalizeKtIdentityWallet(usage, summary)
}
