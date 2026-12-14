import {
  normalizeKtIdentityWallet,
  type KtIdentityWallet
} from '../../../shared/orca-profiles/kt-identity-wallet'
import { getJson } from '../cloud-auth/cloud-json-request'
import type { KtIdentityHumanAccess } from './kt-identity-human-access'
import { ensureManagedRelayKey, shouldUseManagedAccessFallback } from './kt-identity-managed-access'

async function readWallet(baseUrl: string, accessToken: string): Promise<KtIdentityWallet> {
  const endpoint = (path: string): string => new URL(path, `${baseUrl}/`).toString()
  const headers = { 'X-Kito-Token-Name': 'orca' }
  const [usage, summary] = await Promise.all([
    getJson(endpoint('/api/usage/account/'), { accessToken, headers }),
    getJson(endpoint('/api/wallet/v1/summary'), { accessToken, headers })
  ])
  return normalizeKtIdentityWallet(usage, summary)
}

export async function readKtIdentityWallet(
  access: KtIdentityHumanAccess
): Promise<KtIdentityWallet> {
  if (!access.accessToken.trim() || !access.newApiBaseUrl.trim()) {
    throw new Error('invalid_kt_identity_wallet')
  }
  try {
    return await readWallet(access.newApiBaseUrl, access.accessToken)
  } catch (error) {
    if (!shouldUseManagedAccessFallback(error)) {
      throw error
    }
  }
  const relayKey = await ensureManagedRelayKey(access.newApiBaseUrl, access.accessToken)
  return readWallet(access.newApiBaseUrl, relayKey)
}
