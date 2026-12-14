import type { KtIdentityWalletResult } from '../../../shared/orca-profiles/kt-identity-wallet'
import { OrcaCloudRequestError } from '../cloud-auth/orca-cloud-request-error'
import { getOrcaCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import { readKtIdentityWallet } from './kt-identity-wallet-client'
import { readCurrentKtIdentityHumanAccess } from './kt-identity-human-access'

export async function getCurrentKtIdentityWallet(
  userDataPath: string
): Promise<KtIdentityWalletResult> {
  const configState = getOrcaCloudAuthConfig()
  if (!configState.configured || configState.config.provider !== 'kt-identity') {
    return { status: 'unavailable' }
  }
  try {
    const access = await readCurrentKtIdentityHumanAccess(userDataPath)
    if (!access) {
      return { status: 'reconnect-required' }
    }
    return { status: 'ok', wallet: await readKtIdentityWallet(access) }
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
      (error instanceof Error &&
        (error.message.startsWith('invalid_kt_identity_wallet') ||
          error.message === 'invalid_kt_managed_access'))
    ) {
      return { status: 'invalid' }
    }
    return { status: 'offline' }
  }
}
