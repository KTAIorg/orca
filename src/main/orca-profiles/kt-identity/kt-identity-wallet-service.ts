import type { KtIdentityWalletResult } from '../../../shared/orca-profiles/kt-identity-wallet'
import { OrcaCloudRequestError } from '../cloud-auth/orca-cloud-request-error'
import { getOrcaCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import { readKtIdentityWallet } from './kt-identity-wallet-client'
import { runWithFreshOrcaCloudSession } from '../cloud-session/profile-cloud-session-refresh'
import { ensureActiveOrcaProfile } from '../profile-index-store'

export async function getCurrentKtIdentityWallet(
  userDataPath: string
): Promise<KtIdentityWalletResult> {
  const active = ensureActiveOrcaProfile(userDataPath)
  const configState = getOrcaCloudAuthConfig()
  if (!configState.configured || configState.config.provider !== 'kt-identity') {
    return { status: 'unavailable' }
  }
  try {
    const result = await runWithFreshOrcaCloudSession(
      configState.config,
      active,
      userDataPath,
      (session) => readKtIdentityWallet(configState.config, session)
    )
    if (result.status === 'reconnect-required') {
      return { status: 'reconnect-required' }
    }
    return { status: 'ok', wallet: result.value }
  } catch (error) {
    if (error instanceof OrcaCloudRequestError) {
      if (error.statusCode === 401 || error.statusCode === 403) {
        return { status: 'reconnect-required' }
      }
      if (error.statusCode === 404) {
        return { status: 'unavailable' }
      }
      if (error.statusCode === 429 || error.statusCode >= 500) {
        return { status: 'offline' }
      }
      return { status: 'invalid' }
    }
    if (
      error instanceof SyntaxError ||
      (error instanceof Error && error.message.startsWith('invalid_kt_identity_wallet'))
    ) {
      return { status: 'invalid' }
    }
    return { status: 'offline' }
  }
}
