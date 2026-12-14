import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hostCopyEnglish } from '../../../shared/host-copy/host-copy'
import type * as AuthConfig from './profile-cloud-auth-config'

const { beginPkce, commit, configState, exchangeCode, exchangeKt } = vi.hoisted(() => ({
  beginPkce: vi.fn(),
  commit: vi.fn(),
  configState: { config: {} },
  exchangeCode: vi.fn(),
  exchangeKt: vi.fn()
}))

vi.mock('../cloud-session/profile-cloud-session-commit', () => ({
  commitExchangedCloudSession: commit
}))
vi.mock('../profile-index-store', () => ({
  ensureActiveOrcaProfile: () => ({ profile: { id: 'p1' } })
}))
vi.mock('./profile-cloud-auth-status', () => ({
  getOrcaProfileAuthStatusFromProfile: () => ({ state: 'signed-out' })
}))
vi.mock('./profile-cloud-auth-config', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isOrcaCloudDevAuthEnabled: () => false,
  getOrcaCloudAuthConfig: () => ({ configured: true, config: configState.config })
}))
vi.mock('./profile-cloud-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  exchangeOrcaCloudAuthCode: exchangeCode
}))
vi.mock('./profile-cloud-pkce', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  beginOrcaCloudPkceFlow: beginPkce
}))
vi.mock('../kt-identity/kt-identity-profile-connection', () => ({
  exchangeKtIdentityForProfile: exchangeKt
}))
vi.mock('../../runtime/hosts/platform-probe/host-descriptor', () => ({
  loadOrCreateHostInstallationId: async () => 'machine-1'
}))

import { signInCurrentOrcaProfileWithCode } from './profile-cloud-code-sign-in'
import { supersedeCloudConnectAttempts } from './profile-cloud-connect-attempts'
import { connectCurrentOrcaProfile } from './profile-cloud-service'

// The real config reader, loaded during collection: the module itself is mocked above.
const actual = await vi.importActual<typeof AuthConfig>('./profile-cloud-auth-config')

const POLICY_ERROR = 'Invalid ssoDomainHint value in managed policy.'
const refusal = {
  status: 'refused',
  error: hostCopyEnglish('orcaAccountOrgPolicyInvalid', { error: POLICY_ERROR }),
  errorCode: 'orcaAccountOrgPolicyInvalid',
  errorParams: { error: POLICY_ERROR }
}
const failed = {
  status: 'failed',
  error: refusal.error,
  errorCode: 'orcaAccountOrgPolicyInvalid',
  errorParams: { error: POLICY_ERROR }
}

describe('an organization-policy refusal keeps its code on the way out', () => {
  beforeEach(() => {
    commit.mockReset()
    beginPkce.mockReset()
    beginPkce.mockResolvedValue({ code: 'c', respond: vi.fn() })
    exchangeCode.mockReset()
    exchangeCode.mockResolvedValue({})
    exchangeKt.mockReset()
    configState.config = {}
  })

  it('through a code sign-in', async () => {
    commit.mockResolvedValue(refusal)
    const configState = actual.getOrcaCloudAuthConfig(
      { ORCA_CLOUD_API_URL: 'http://127.0.0.1:9', ORCA_CLOUD_CLIENT_ID: 'client' },
      false,
      false
    )
    if (!configState.configured) {
      throw new Error('expected a configured Orca Cloud')
    }
    const result = await signInCurrentOrcaProfileWithCode('/user-data', configState.config, {
      code: 'c',
      codeVerifier: 'v',
      nonce: 'n',
      redirectUri: 'https://cloud.example.test/code',
      state: 's'
    })
    expect(result).toMatchObject(failed)
  })

  it('through the desktop browser sign-in', async () => {
    commit.mockResolvedValue(refusal)
    await expect(connectCurrentOrcaProfile('/user-data', async () => {})).resolves.toMatchObject(
      failed
    )
  })

  it('leaves an uncoded refusal without a code', async () => {
    commit.mockResolvedValue({ status: 'refused', error: 'This link belongs to another account.' })
    const result = await connectCurrentOrcaProfile('/user-data', async () => {})
    expect(result).toMatchObject({
      status: 'failed',
      error: 'This link belongs to another account.'
    })
    expect(result).not.toHaveProperty('errorCode', expect.anything())
  })

  it('answers the browser when the official code exchange fails', async () => {
    const respond = vi.fn()
    beginPkce.mockResolvedValue({ code: 'c', respond })
    exchangeCode.mockRejectedValue(new Error('exchange failed'))

    await expect(connectCurrentOrcaProfile('/user-data', async () => {})).resolves.toMatchObject({
      status: 'failed',
      error: 'exchange failed'
    })
    expect(respond).toHaveBeenCalledOnce()
  })

  it('passes a superseded official exchange through commit cleanup', async () => {
    exchangeCode.mockImplementation(async () => {
      supersedeCloudConnectAttempts()
      return {}
    })
    commit.mockResolvedValue({ status: 'cancelled' })

    await expect(connectCurrentOrcaProfile('/user-data', async () => {})).resolves.toMatchObject({
      status: 'cancelled'
    })
    expect(commit).toHaveBeenCalledOnce()
  })

  it.each([
    ['cancelled', new Error('KT Identity sign-in was cancelled.')],
    ['cancelled', new Error('KT Identity sign-in was denied. Start again.')],
    ['cancelled', new DOMException('aborted', 'AbortError')],
    ['timed-out', new Error('KT Identity sign-in expired. Start again.')],
    ['timed-out', new Error('KT Identity sign-in was expired. Start again.')]
  ])('maps a KT approval outcome to %s', async (status, error) => {
    configState.config = { provider: 'kt-identity' }
    exchangeKt.mockRejectedValue(error)

    await expect(connectCurrentOrcaProfile('/user-data', async () => {})).resolves.toMatchObject({
      status
    })
    expect(commit).not.toHaveBeenCalled()
  })
})
