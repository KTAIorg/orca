import { getOrcaCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import { readFreshOrcaCloudSession } from '../cloud-session/profile-cloud-session-refresh'
import { ensureActiveOrcaProfile } from '../profile-index-store'

export type KtIdentityHumanAccess = {
  accessToken: string
  newApiBaseUrl: string
}

export async function readCurrentKtIdentityHumanAccess(
  userDataPath: string
): Promise<KtIdentityHumanAccess | null> {
  const configState = getOrcaCloudAuthConfig()
  if (
    !configState.configured ||
    configState.config.provider !== 'kt-identity' ||
    !configState.config.newApiBaseUrl
  ) {
    return null
  }
  const active = ensureActiveOrcaProfile(userDataPath)
  const result = await readFreshOrcaCloudSession(configState.config, active, userDataPath)
  if (result.status !== 'found') {
    return null
  }
  const cloud = active.profile.cloud
  const identity = result.session.identity
  const accessToken = result.session.accessToken.trim()
  if (
    result.session.provider !== 'kt-identity' ||
    !cloud ||
    !identity ||
    identity.userId !== cloud.userId ||
    identity.cloudProfileId !== cloud.cloudProfileId ||
    cloud.cloudProfileId !== `kt-identity:${cloud.userId}` ||
    !accessToken
  ) {
    return null
  }
  return { accessToken, newApiBaseUrl: configState.config.newApiBaseUrl }
}
