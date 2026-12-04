import type { ConnectCurrentOrcaProfileResult } from '../../../shared/orca-profiles/orca-profiles'
import { getOrcaCloudAuthConfig, type OrcaCloudAuthConfig } from './profile-cloud-auth-config'
import { exchangeOrcaCloudAuthCode } from './profile-cloud-client'
import type { OrcaCloudAuthorizationCode } from './profile-cloud-pkce'
import { beginOrcaCloudPkceFlow, type OrcaCloudBrowserReturn } from './profile-cloud-pkce'
import { orcaCloudCallbackOutcomeOf } from './profile-cloud-callback-page'
import {
  endOrcaCloudSignInProgress,
  setOrcaCloudSignInLink,
  startOrcaCloudSignInProgress
} from './profile-cloud-sign-in-progress'
import { exchangeKtIdentityForProfile } from '../kt-identity/kt-identity-profile-connection'
import { getOrcaProfileAuthStatusFromProfile } from './profile-cloud-auth-status'
import { getCurrentOrcaProfileAuthStatus } from './profile-cloud-service'
import { cloudConnectionResult } from './profile-cloud-connection-result'
import * as connectAttempts from './profile-cloud-connect-attempts'
import {
  commitExchangedCloudSession,
  type CloudSessionCommitGuards
} from '../cloud-session/profile-cloud-session-commit'
import type { OrcaCloudSessionExchangeResponse } from '../cloud-session/profile-cloud-session-exchange'
import { ensureActiveOrcaProfile } from '../profile-index-store'
import { loadOrCreateHostInstallationId } from '../../runtime/hosts/platform-probe/host-descriptor'

export async function connectCurrentOrcaProfileWithBackend(
  userDataPath: string,
  openBrowser: (url: string) => Promise<void>,
  mayCommit?: CloudSessionCommitGuards['mayCommit']
): Promise<ConnectCurrentOrcaProfileResult> {
  const active = ensureActiveOrcaProfile(userDataPath)
  const auth = () => getOrcaProfileAuthStatusFromProfile(active, userDataPath)
  const configState = getOrcaCloudAuthConfig()
  if (!configState.configured) {
    return {
      status: 'unconfigured',
      auth: getOrcaProfileAuthStatusFromProfile(active, userDataPath)
    }
  }

  const attempt = connectAttempts.beginCloudConnectAttempt()
  const browserWait = new AbortController()
  startOrcaCloudSignInProgress(attempt, () => browserWait.abort(), {
    provider: configState.config.provider
  })
  let respondToBrowser: OrcaCloudBrowserReturn['respond'] | undefined
  const finish = (result: ConnectCurrentOrcaProfileResult): ConnectCurrentOrcaProfileResult => {
    respondToBrowser?.(orcaCloudCallbackOutcomeOf(result))
    return result
  }
  try {
    let exchange: OrcaCloudSessionExchangeResponse
    if (configState.config.provider === 'kt-identity') {
      exchange = await exchangeKtIdentityForProfile({
        config: configState.config,
        attempt,
        signal: browserWait.signal,
        openBrowser
      })
    } else {
      const code = await beginOrcaCloudPkceFlow(configState.config, active.profile.id, {
        openBrowser,
        signal: browserWait.signal,
        onAuthorizeUrl: (link) => setOrcaCloudSignInLink(attempt, link)
      })
      respondToBrowser = code.respond
      setOrcaCloudSignInLink(attempt, null)
      exchange = await exchangeOrcaCloudAuthCode(configState.config, {
        ...code,
        localProfileId: active.profile.id
      })
    }
    return finish(
      await signInCurrentOrcaProfileWithCode(userDataPath, configState.config, exchange, {
        mayCommit
      })
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message === 'orca_cloud_auth_timeout') {
      return finish({
        status: connectAttempts.isNewestCloudConnectAttempt(attempt) ? 'timed-out' : 'cancelled',
        auth: auth()
      })
    }
    if (message === 'orca_cloud_auth_denied' || message === 'orca_cloud_auth_cancelled') {
      return finish({
        status: 'cancelled',
        auth: auth()
      })
    }
    return finish({
      status: 'failed',
      auth: auth(),
      error: message
    })
  } finally {
    endOrcaCloudSignInProgress(attempt)
  }
}

/** Redeems a code whose browser leg ran on another device; the verifier never left this host. */
export async function signInCurrentOrcaProfileWithCode(
  userDataPath: string,
  config: OrcaCloudAuthConfig,
  code: OrcaCloudAuthorizationCode | OrcaCloudSessionExchangeResponse,
  guards: CloudSessionCommitGuards = {}
): Promise<ConnectCurrentOrcaProfileResult> {
  const active = ensureActiveOrcaProfile(userDataPath)
  const attempt = connectAttempts.beginCloudConnectAttempt()
  const auth = () => getCurrentOrcaProfileAuthStatus(userDataPath)
  let exchange: Awaited<ReturnType<typeof exchangeOrcaCloudAuthCode>>
  if ('accessToken' in code) {
    exchange = code
  } else {
    if (config.provider === 'kt-identity') {
      return {
        status: 'failed',
        auth: auth(),
        error: 'KT Identity sign-in uses device approval, not an Orca Cloud authorization code.'
      }
    }
    try {
      exchange = await exchangeOrcaCloudAuthCode(config, {
        ...code,
        localProfileId: active.profile.id,
        // Created if missing: a first sign-in may come before anything else wrote it.
        machineId: await loadOrCreateHostInstallationId(userDataPath).catch(() => null)
      })
    } catch (error) {
      return {
        status: 'failed',
        auth: auth(),
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }
  const outcome = await commitExchangedCloudSession({
    config,
    profileId: active.profile.id,
    userDataPath,
    attempt,
    exchange,
    guards
  })
  return cloudConnectionResult(outcome, auth)
}
