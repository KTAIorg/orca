import type {
  ConnectCurrentOrcaProfileResult,
  OrcaProfileAuthStatus
} from '../../../shared/orca-profiles/orca-profiles'
import type { CloudSessionCommitOutcome } from '../cloud-session/profile-cloud-session-commit'

export function cloudConnectionResult(
  outcome: CloudSessionCommitOutcome,
  auth: () => OrcaProfileAuthStatus
): ConnectCurrentOrcaProfileResult {
  if (outcome.status === 'cancelled') {
    return { status: 'cancelled', auth: auth() }
  }
  if (outcome.status === 'refused') {
    return { status: 'failed', auth: auth(), error: outcome.error }
  }
  return {
    status: 'connected',
    auth: auth(),
    activeProfileId: outcome.list.activeProfileId,
    profiles: outcome.list.profiles
  }
}

export function cloudConnectionErrorResult(
  error: unknown,
  auth: OrcaProfileAuthStatus,
  options: { cancelled: boolean; newest: boolean }
): ConnectCurrentOrcaProfileResult {
  const message = error instanceof Error ? error.message : String(error)
  const ktCancelled =
    options.cancelled ||
    (error instanceof Error && error.name === 'AbortError') ||
    message === 'KT Identity sign-in was cancelled.' ||
    message === 'KT Identity sign-in was denied. Start again.'
  const ktExpired =
    message === 'KT Identity sign-in expired. Start again.' ||
    message === 'KT Identity sign-in was expired. Start again.'
  if ((message === 'orca_cloud_auth_timeout' || ktExpired) && options.newest) {
    return { status: 'timed-out', auth }
  }
  if (
    message === 'orca_cloud_auth_timeout' ||
    message === 'orca_cloud_auth_denied' ||
    message === 'orca_cloud_auth_cancelled' ||
    ktCancelled
  ) {
    return { status: 'cancelled', auth }
  }
  return { status: 'failed', auth, error: message }
}
