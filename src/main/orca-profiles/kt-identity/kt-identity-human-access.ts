import { readFile } from 'node:fs/promises'
import { getOrcaCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import { readFreshOrcaCloudSession } from '../cloud-session/profile-cloud-session-refresh'
import { normalizeProfileIndex } from '../profile-index-schema'
import type { ActiveOrcaProfileState } from '../profile-index-store'
import {
  getOrcaProfileDataFile,
  getOrcaProfileDirectory,
  getOrcaProfileIndexPath,
  getOrcaProfileStateDatabaseFile
} from '../profile-storage-paths'

export type KtIdentityHumanAccess = {
  accessToken: string
  newApiBaseUrl: string
}

export async function readActiveOrcaProfile(
  userDataPath: string
): Promise<ActiveOrcaProfileState | null> {
  const indexPath = getOrcaProfileIndexPath(userDataPath)
  for (const candidate of [indexPath, `${indexPath}.bak`]) {
    try {
      const index = normalizeProfileIndex(JSON.parse(await readFile(candidate, 'utf8')))
      const profile = index?.profiles.find((profile) => profile.id === index.activeProfileId)
      if (!index || !profile) {
        continue
      }
      return {
        index,
        profile,
        dataFile: getOrcaProfileDataFile(profile.id, userDataPath),
        stateDatabaseFile: getOrcaProfileStateDatabaseFile(profile.id, userDataPath),
        profileDirectory: getOrcaProfileDirectory(profile.id, userDataPath)
      }
    } catch {}
  }
  return null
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
  const active = await readActiveOrcaProfile(userDataPath)
  if (!active) {
    return null
  }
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
