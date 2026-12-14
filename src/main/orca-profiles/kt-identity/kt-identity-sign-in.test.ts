import { createServer, type Server } from 'node:http'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// Local TCP addresses expose a numeric port; Unix socket names are rejected.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  _resetSecretStoreForTests,
  setSecretStore
} from '../../../shared/secure-storage/secret-store'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import type { OrcaCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import { signInCurrentOrcaProfileWithCode } from '../cloud-auth/profile-cloud-code-sign-in'
import { signOutCurrentOrcaProfile } from '../cloud-auth/profile-cloud-service'
import { readCloudSession } from '../cloud-session/profile-cloud-session-owner'
import { saveOrcaCloudSession } from '../cloud-session/profile-cloud-session-store'
import { readFreshOrcaCloudSession } from '../cloud-session/profile-cloud-session-refresh'
import { ensureActiveOrcaProfile } from '../profile-index-store'
import { OrcaAccountService } from '../orca-account-service'
import { runServerSignIn } from '../orca-server-sign-in-run'
import { OrcaServerSignIn } from '../orca-server-sign-in'
import { resolveKtIdentityCloudAuthConfig } from './kt-identity-config'
import {
  createKtIdentityProfile,
  signInWithKtIdentity,
  type KtIdentitySignInOptions
} from './kt-identity-sign-in'
import {
  refreshKtIdentityCapabilities,
  refreshKtIdentitySession,
  revokeKtIdentitySession,
  selectKtIdentityOrganization
} from './kt-identity-session'

function options(overrides: Partial<KtIdentitySignInOptions> = {}): KtIdentitySignInOptions {
  return {
    clientId: 'orca-desktop',
    clientType: 'orca_desktop',
    deviceName: 'Orca on test-host',
    onPrompt: () => undefined,
    ...overrides
  }
}

describe('KT Identity device sign-in', () => {
  let server: Server
  let config: OrcaCloudAuthConfig
  let userDataPath: string
  let approvalStatus: string
  let expectedClientType: string
  let expectedClientId: string
  let loginCount: number
  let exchangeCount: number
  let requestedHints: (string | undefined)[]
  let verificationUrl: string
  let revokedDeviceIds: string[]
  let revocationAccessTokens: (string | undefined)[]
  let rejectInitialRevocation: boolean
  let availableWorkspaceIds: string[]
  let capabilityStatus: number
  let approvalIntervalSeconds: number
  let onApprovalPoll: (() => void) | undefined
  let onCapabilitiesRequest: (() => void) | undefined
  let orcaLogoutBodies: unknown[]
  let walletMode: 'ok' | 'empty' | 'invalid' | 'revoked' | 'offline' | 'unsupported'
  let walletRequests: { path: string; authorization?: string; tokenName?: string }[]
  let ensureMode: 'ok' | 'unauthorized' | 'invalid'
  let ensureRequests: { authorization?: string; body?: unknown }[]
  let managedRelayKey: string

  beforeEach(async () => {
    approvalStatus = 'approved'
    expectedClientType = 'orca_desktop'
    expectedClientId = 'orca-desktop'
    loginCount = 0
    exchangeCount = 0
    requestedHints = []
    verificationUrl = 'https://t.me/kt_official_service_bot?start=login_test'
    revokedDeviceIds = []
    revocationAccessTokens = []
    rejectInitialRevocation = false
    availableWorkspaceIds = ['ws-prod', 'ws-dev']
    capabilityStatus = 200
    approvalIntervalSeconds = 0.001
    onApprovalPoll = undefined
    onCapabilitiesRequest = undefined
    orcaLogoutBodies = []
    walletMode = 'ok'
    walletRequests = []
    ensureMode = 'ok'
    ensureRequests = []
    managedRelayKey = randomUUID()
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    userDataPath = mkdtempSync(join(tmpdir(), 'orca-kt-identity-'))
    setSecretStore({
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from(Buffer.from(value).toString('base64')),
      decryptString: (cipher) => Buffer.from(cipher.toString(), 'base64').toString(),
      describeProtectionGap: () => null,
      describeSealing: () => ({ kind: 'os-keychain' })
    })
    server = createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = []
        for await (const chunk of req) {
          chunks.push(Buffer.from(chunk))
        }
        const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : {}
        const write = (status: number, value?: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' })
          res.end(value === undefined ? undefined : JSON.stringify(value))
        }
        if (req.method === 'POST' && req.url === '/identity/v1/device/sessions') {
          loginCount += 1
          expect(body.client_type).toBe(expectedClientType)
          expect(body.client_id).toBe(expectedClientId)
          requestedHints.push(body.requested_account_hint)
          write(201, {
            session_id: `login-${loginCount}`,
            user_code: '123456',
            opaque_code: `opaque-${loginCount}`,
            login_url: verificationUrl,
            login_deeplink: 'tg://resolve?domain=kt_official_service_bot&start=login_test',
            status: 'pending',
            expires_at: new Date(Date.now() + 60_000).toISOString(),
            interval: approvalIntervalSeconds
          })
          return
        }
        if (
          req.method === 'GET' &&
          /^\/identity\/v1\/device\/sessions\/login-\d+$/.test(req.url ?? '')
        ) {
          onApprovalPoll?.()
          write(200, {
            user_code: '123456',
            status: approvalStatus,
            expires_at: new Date(Date.now() + 60_000).toISOString()
          })
          return
        }
        const exchange = /^\/identity\/v1\/device\/sessions\/(login-\d+)\/token$/.exec(
          req.url ?? ''
        )
        if (req.method === 'POST' && exchange) {
          exchangeCount += 1
          const id = exchange[1].split('-')[1]
          expect(body.opaque_code).toBe(`opaque-${id}`)
          write(200, {
            access_token: `access-${id}`,
            refresh_token: 'refresh-one',
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
            refresh_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
            device_session_id: `device-${id}`,
            subject: 'kt-account-1'
          })
          return
        }
        if (req.method === 'POST' && req.url === '/identity/v1/device/token/refresh') {
          expect(body.refresh_token).toBe('refresh-one')
          write(200, {
            access_token: 'access-refreshed',
            refresh_token: 'refresh-one',
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
            refresh_expires_at: new Date(Date.now() + 172_800_000).toISOString(),
            device_session_id: 'device-1',
            subject: 'kt-account-1'
          })
          return
        }
        if (req.method === 'GET' && req.url === '/identity/v1/account/me') {
          expect(req.headers.authorization).toMatch(/^Bearer access-/)
          write(200, {
            account: { id: 'kt-account-1', accountNo: 'KT-001', displayName: 'Test User' },
            profile: { email: 'person@example.test' },
            organizations: [
              {
                workspaceId: 'ws-prod',
                workspaceKey: 'prod',
                workspaceName: 'Production',
                status: 'active',
                membershipStatus: 'active'
              },
              {
                workspaceId: 'ws-dev',
                workspaceKey: 'dev',
                workspaceName: 'Development',
                status: 'active',
                membershipStatus: 'active'
              }
            ].filter((organization) => availableWorkspaceIds.includes(organization.workspaceId))
          })
          return
        }
        if (req.method === 'GET' && req.url === '/identity/v1/auth/introspect') {
          write(200, {
            active: true,
            principalKind: 'user',
            accountId: 'kt-account-1',
            accountNo: 'KT-001',
            expiresAt: new Date(Date.now() + 3_600_000).toISOString()
          })
          return
        }
        if (req.method === 'GET' && req.url === '/v1/desktop/auth/capabilities') {
          onCapabilitiesRequest?.()
          write(capabilityStatus, {
            capabilities: { flags: { 'share.create': true, 'relay.use': true }, refreshedAt: 1 }
          })
          return
        }
        if (req.method === 'POST' && req.url === '/api/iam/token/ensure') {
          ensureRequests.push({ authorization: req.headers.authorization, body })
          const status = ensureMode === 'unauthorized' ? 401 : 200
          write(
            status,
            ensureMode === 'invalid' ? { data: {} } : { data: { key: managedRelayKey } }
          )
          return
        }
        if (
          req.method === 'GET' &&
          (req.url === '/api/usage/account/' || req.url === '/api/wallet/v1/summary')
        ) {
          const tokenName = req.headers['x-kito-token-name']
          walletRequests.push({
            path: req.url,
            authorization: req.headers.authorization,
            tokenName: typeof tokenName === 'string' ? tokenName : undefined
          })
          const status =
            walletMode === 'unsupported' &&
            req.headers.authorization !== `Bearer ${managedRelayKey}`
              ? 404
              : walletMode === 'revoked'
                ? 401
                : walletMode === 'offline'
                  ? 503
                  : 200
          if (req.url === '/api/usage/account/') {
            write(status, {
              success: true,
              data: {
                remain_quota: walletMode === 'invalid' ? 'invalid' : 12_500_000,
                used_quota: 3_750_000
              }
            })
          } else {
            write(status, {
              success: true,
              data: {
                recent_topups:
                  walletMode === 'empty'
                    ? []
                    : [
                        {
                          trade_no: 'pending-order',
                          usd: 11,
                          status: 'pending',
                          create_time: 1_767_438_700,
                          complete_time: 0
                        },
                        {
                          trade_no: 'topup-fixture-1',
                          usd: 20,
                          status: 'success',
                          create_time: 1_767_438_600,
                          complete_time: 1_767_438_660
                        },
                        {
                          trade_no: 'unknown-order',
                          usd: 10,
                          create_time: 1_767_438_500,
                          complete_time: 0
                        }
                      ]
              }
            })
          }
          return
        }
        if (req.method === 'POST' && req.url === '/v1/desktop/auth/logout') {
          orcaLogoutBodies.push(body)
          write(200, {})
          return
        }
        const revoke = /^\/identity\/v1\/device\/device-sessions\/(device-\d+)$/.exec(req.url ?? '')
        if (req.method === 'DELETE' && revoke) {
          revocationAccessTokens.push(req.headers.authorization)
          if (rejectInitialRevocation && req.headers.authorization === 'Bearer access-1') {
            rejectInitialRevocation = false
            write(401, { code: 'identity_token_expired' })
            return
          }
          revokedDeviceIds.push(revoke[1])
          write(204)
          return
        }
        write(404, { code: 'unexpected_route' })
      } catch (error) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ message: String(error) }))
      }
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') {
      throw new Error('expected a local TCP address')
    }
    const origin = `http://127.0.0.1:${address.port}`
    const resolved = resolveKtIdentityCloudAuthConfig(
      {
        KT_IDENTITY_BASE_URL: origin,
        KT_NEWAPI_BASE_URL: origin,
        ORCA_CLOUD_CAPABILITIES_URL: `${origin}/v1/desktop/auth/capabilities`
      },
      false
    )
    if (!resolved.configured) {
      throw new Error(resolved.setupMessage)
    }
    config = resolved.config
    vi.stubEnv('ORCA_ACCOUNT_BACKEND', 'kt-identity')
    vi.stubEnv('KT_IDENTITY_BASE_URL', origin)
    vi.stubEnv('KT_NEWAPI_BASE_URL', origin)
    vi.stubEnv('ORCA_CLOUD_CAPABILITIES_URL', `${origin}/v1/desktop/auth/capabilities`)
  })

  afterEach(async () => {
    rmSync(userDataPath, { recursive: true, force: true })
    _resetSecretStoreForTests()
    installFakeAppEnvironment()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('signs in, seals the session, refreshes, changes organization and revokes the device', async () => {
    const prompt = { url: '', userCode: '' }
    const exchange = await signInWithKtIdentity(
      config,
      options({
        onPrompt: (value) => {
          prompt.url = value.verificationUrl
          prompt.userCode = value.userCode
        }
      })
    )
    expect(prompt).toEqual({
      url: 'https://t.me/kt_official_service_bot?start=login_test',
      userCode: '123456'
    })
    expect(exchange.cloud).toMatchObject({
      userId: 'kt-account-1',
      cloudProfileId: 'kt-identity:kt-account-1',
      email: 'person@example.test',
      displayName: 'Test User'
    })
    expect(exchange.capabilities.flags).toMatchObject({ 'share.create': true, 'relay.use': false })
    expect(exchange.deviceSessionId).toBe('device-1')

    const committed = await signInCurrentOrcaProfileWithCode(userDataPath, config, exchange, {
      requireSealedStorage: true
    })
    expect(committed.status).toBe('connected')
    if (committed.status !== 'connected') {
      throw new Error('expected the KT session to be committed')
    }
    const stored = readCloudSession(committed.activeProfileId, userDataPath)
    if (stored.status !== 'found') {
      throw new Error('expected a sealed KT device session')
    }
    expect(stored).toMatchObject({
      persistence: 'encrypted',
      session: { deviceSessionId: 'device-1', refreshToken: 'refresh-one' }
    })

    const active = ensureActiveOrcaProfile(userDataPath)
    saveOrcaCloudSession(committed.activeProfileId, userDataPath, {
      ...stored.session,
      expiresAt: 0
    })
    await expect(
      readFreshOrcaCloudSession({ ...config, provider: undefined }, active, userDataPath)
    ).resolves.toEqual({ status: 'reconnect-required' })

    const selected = await selectKtIdentityOrganization(config, stored.session, 'ws-dev')
    expect(selected.cloud).toMatchObject({ activeOrgId: 'ws-dev', activeOrgName: 'Development' })
    const refreshed = await refreshKtIdentitySession(config, {
      ...stored.session,
      activeOrgId: 'ws-dev'
    })
    expect(refreshed).toMatchObject({
      accessToken: 'access-refreshed',
      refreshToken: 'refresh-one',
      deviceSessionId: 'device-1',
      cloud: { userId: 'kt-account-1', activeOrgId: 'ws-dev' }
    })

    let profileBrowserUrl = ''
    const anotherProfile = await createKtIdentityProfile(
      config,
      stored.session,
      { orgId: 'ws-dev', name: 'Second profile' },
      async (url) => {
        profileBrowserUrl = url
      }
    )
    expect(profileBrowserUrl).toContain('https://t.me/')
    expect(requestedHints).toEqual([undefined, 'KT-001'])
    expect(anotherProfile).toMatchObject({
      deviceSessionId: 'device-2',
      refreshToken: 'refresh-one',
      cloud: { activeOrgId: 'ws-dev' }
    })

    await revokeKtIdentitySession(config, stored.session)
    expect(revokedDeviceIds).toEqual(['device-1'])
  })

  it('signs in and revokes an Orca server through the existing host flow', async () => {
    expectedClientType = 'orca_server'
    expectedClientId = 'orca-server'
    const account = new OrcaAccountService({
      openBrowser: async () => undefined,
      userDataPath: () => userDataPath
    })
    const signIn = new OrcaServerSignIn({ account, machineLabel: () => 'Orca on test-server' })
    try {
      const flow = signIn.startSignIn('test-owner', 'sign-in', { approveInBrowser: true })
      let completed = flow
      while (completed.phase === 'starting' || completed.phase === 'waiting') {
        completed = await signIn.waitSignIn('test-owner', flow.flowId, completed.revision)
      }
      expect(completed).toMatchObject({ phase: 'signedIn' })
      expect(signIn.status()).toMatchObject({
        state: 'signed-in',
        provider: 'kt-identity',
        storage: { kind: 'os-keychain' }
      })
      const saved = readCloudSession(account.getAuthStatus().activeProfileId, userDataPath)
      expect(saved).toMatchObject({
        status: 'found',
        persistence: 'encrypted',
        session: { deviceSessionId: 'device-1' }
      })
    } finally {
      signIn.dispose()
    }
    const signedOut = await account.signOut()
    expect(revokedDeviceIds).toEqual(['device-1'])
    expect(signedOut).toMatchObject({ status: 'signed-out', auth: { state: 'local' } })
  })

  it('cancels without exchanging a device token', async () => {
    approvalStatus = 'pending'
    const controller = new AbortController()
    const pending = signInWithKtIdentity(
      config,
      options({
        signal: controller.signal,
        onPrompt: () => controller.abort()
      })
    )
    await expect(pending).rejects.toThrow()
    expect(exchangeCount).toBe(0)
    expect(revokedDeviceIds).toEqual([])
  })

  it('revokes a newly issued device when its requested workspace is unavailable', async () => {
    await expect(
      signInWithKtIdentity(config, options({ preferredOrgId: 'ws-missing' }))
    ).rejects.toThrow('not a member')
    expect(revokedDeviceIds).toEqual(['device-1'])
  })

  it('rejects a public cleartext verification link before opening the browser', async () => {
    verificationUrl = 'http://identity.example.test/approve'
    let prompted = false
    await expect(
      signInWithKtIdentity(
        config,
        options({
          onPrompt: () => {
            prompted = true
          }
        })
      )
    ).rejects.toThrow('invalid_kt_identity_verification_url')
    expect(prompted).toBe(false)
    expect(exchangeCount).toBe(0)
  })

  it('propagates cancellation instead of converting it to a capability fallback', async () => {
    const controller = new AbortController()
    capabilityStatus = 503
    onCapabilitiesRequest = () => controller.abort()

    await expect(
      signInWithKtIdentity(config, options({ signal: controller.signal }))
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(revokedDeviceIds).toEqual(['device-1'])
  })

  it('continues sign-in without a fresh confirmation when capabilities return 404', async () => {
    capabilityStatus = 404

    const session = await signInWithKtIdentity(config, options())

    expect(session.capabilities).toMatchObject({ refreshedAt: 0, refreshedAtSource: 'fallback' })
  })

  it.each([404, 429, 500])(
    'preserves the last capability confirmation after a %i response',
    async (status) => {
      const session = await signInWithKtIdentity(config, options())
      const previous = {
        ...session.capabilities,
        refreshedAt: 123,
        receivedAt: 456,
        refreshedAtSource: 'server' as const
      }
      capabilityStatus = status

      const refreshed = await refreshKtIdentityCapabilities(config, {
        ...session,
        capabilities: previous,
        identity: {
          userId: session.cloud.userId,
          cloudProfileId: session.cloud.cloudProfileId
        }
      })

      expect(refreshed.capabilities).toBe(previous)
    }
  )

  it.each([401, 403])('fails authentication when capabilities return %i', async (status) => {
    capabilityStatus = status

    await expect(signInWithKtIdentity(config, options())).rejects.toMatchObject({
      statusCode: status
    })
    expect(revokedDeviceIds).toEqual(['device-1'])
  })

  it('falls back from an obsolete saved workspace without weakening explicit selection', async () => {
    const session = await signInWithKtIdentity(config, options({ preferredOrgId: 'ws-prod' }))
    availableWorkspaceIds = ['ws-dev']

    const refreshed = await refreshKtIdentitySession(config, {
      ...session,
      activeOrgId: 'ws-prod',
      identity: {
        userId: session.cloud.userId,
        cloudProfileId: session.cloud.cloudProfileId
      }
    })

    expect(refreshed.cloud).toMatchObject({ activeOrgId: 'ws-dev' })
    await expect(
      signInWithKtIdentity(config, options({ preferredOrgId: 'ws-missing' }))
    ).rejects.toThrow('not a member')
  })

  it('cancels immediately when a poll fails after abort', async () => {
    approvalStatus = 'pending'
    approvalIntervalSeconds = 60
    const controller = new AbortController()
    onApprovalPoll = () => controller.abort()

    await expect(
      signInWithKtIdentity(config, options({ signal: controller.signal }))
    ).rejects.toThrow('KT Identity sign-in was cancelled.')
    expect(exchangeCount).toBe(0)
  })

  it('rejects loopback verification links in packaged builds', async () => {
    installFakeAppEnvironment({ isPackaged: () => true })
    verificationUrl = 'http://127.0.0.1/approve'

    await expect(signInWithKtIdentity(config, options())).rejects.toThrow(
      'invalid_kt_identity_verification_url'
    )
    expect(exchangeCount).toBe(0)
  })

  it('revokes a completed server exchange when cancellation reaches the guarded commit', async () => {
    expectedClientType = 'orca_server'
    expectedClientId = 'orca-server'
    const controller = new AbortController()
    const account = new OrcaAccountService({
      openBrowser: async () => undefined,
      userDataPath: () => userDataPath
    })

    await expect(
      runServerSignIn(
        {
          account,
          env: {
            ORCA_ACCOUNT_BACKEND: 'kt-identity',
            KT_IDENTITY_BASE_URL: config.apiBaseUrl,
            ORCA_CLOUD_CAPABILITIES_URL: config.capabilitiesEndpoint,
            ORCA_CLOUD_SERVER_CLIENT_ID: 'orca-server'
          },
          signInKt: async (ktConfig, signInOptions) => {
            const exchange = await signInWithKtIdentity(ktConfig, signInOptions)
            controller.abort()
            return exchange
          }
        },
        'sign-in',
        {
          signal: controller.signal,
          stopped: () => (controller.signal.aborted ? 'cancelled' : null),
          onPrompt: () => undefined,
          nextCode: () => Promise.reject(new Error('KT does not use a pasted code'))
        },
        () => {
          throw new Error('a cancelled sign-in must not publish')
        }
      )
    ).rejects.toThrow('The sign-in was stopped')
    await vi.waitFor(() => expect(revokedDeviceIds).toEqual(['device-1']))
    expect(readCloudSession(account.getAuthStatus().activeProfileId, userDataPath)).toMatchObject({
      status: 'missing'
    })
  })

  it('never posts a saved KT refresh token to Orca Cloud after a backend switch', async () => {
    const exchange = await signInWithKtIdentity(config, options())
    await signInCurrentOrcaProfileWithCode(userDataPath, config, exchange, {
      requireSealedStorage: true
    })
    vi.stubEnv('ORCA_ACCOUNT_BACKEND', 'orca-cloud')
    vi.stubEnv('ORCA_CLOUD_API_URL', config.apiBaseUrl)
    vi.stubEnv('ORCA_CLOUD_CLIENT_ID', 'orca-desktop')

    await signOutCurrentOrcaProfile(userDataPath)

    expect(orcaLogoutBodies).toEqual([])
    expect(revokedDeviceIds).toEqual([])
  })

  it('loads only successful KT wallet topups and replaces data on refresh', async () => {
    const exchange = await signInWithKtIdentity(config, options())
    await signInCurrentOrcaProfileWithCode(userDataPath, config, exchange, {
      requireSealedStorage: true
    })
    const account = new OrcaAccountService({
      openBrowser: async () => undefined,
      userDataPath: () => userDataPath
    })

    const result = await account.wallet()

    expect(result).toMatchObject({
      status: 'ok',
      wallet: {
        balanceUsd: 25,
        usedUsd: 7.5,
        recentTopups: [{ tradeNo: 'topup-fixture-1', amountUsd: 20, createdAt: 1_767_438_660_000 }]
      }
    })
    expect(walletRequests).toHaveLength(2)
    for (const request of walletRequests) {
      expect(request).toMatchObject({ authorization: 'Bearer access-1', tokenName: 'orca' })
    }
    expect(JSON.stringify(result)).not.toContain('access-1')
    expect(JSON.stringify(result)).not.toContain('refresh-one')

    walletMode = 'empty'
    await expect(account.wallet()).resolves.toMatchObject({
      status: 'ok',
      wallet: { recentTopups: [] }
    })
  })

  it('reports invalid wallet data instead of showing stale values', async () => {
    const exchange = await signInWithKtIdentity(config, options())
    await signInCurrentOrcaProfileWithCode(userDataPath, config, exchange)
    const account = new OrcaAccountService({
      openBrowser: async () => undefined,
      userDataPath: () => userDataPath
    })
    walletMode = 'invalid'

    await expect(account.wallet()).resolves.toEqual({ status: 'invalid' })
  })

  it.each([
    ['revoked', 'reconnect-required'],
    ['offline', 'offline']
  ] as const)('reports a %s wallet response without stale data', async (mode, status) => {
    const exchange = await signInWithKtIdentity(config, options())
    await signInCurrentOrcaProfileWithCode(userDataPath, config, exchange)
    const account = new OrcaAccountService({
      openBrowser: async () => undefined,
      userDataPath: () => userDataPath
    })
    walletMode = mode
    ensureMode = mode === 'revoked' ? 'unauthorized' : 'ok'

    await expect(account.wallet()).resolves.toEqual({ status })
  })

  it('falls back to a managed orca relay key only for wallet reads', async () => {
    const exchange = await signInWithKtIdentity(config, options())
    await signInCurrentOrcaProfileWithCode(userDataPath, config, exchange)
    const account = new OrcaAccountService({
      openBrowser: async () => undefined,
      userDataPath: () => userDataPath
    })
    walletMode = 'unsupported'

    const result = await account.wallet()

    expect(result).toMatchObject({ status: 'ok', wallet: { balanceUsd: 25, usedUsd: 7.5 } })
    expect(ensureRequests).toEqual([{ authorization: 'Bearer access-1', body: { name: 'orca' } }])
    expect(walletRequests).toHaveLength(4)
    expect(
      walletRequests.slice(0, 2).every((request) => request.authorization === 'Bearer access-1')
    ).toBe(true)
    expect(
      walletRequests
        .slice(2)
        .every((request) => request.authorization === `Bearer ${managedRelayKey}`)
    ).toBe(true)
    expect(JSON.stringify(result)).not.toContain(managedRelayKey)
    expect(JSON.stringify(result)).not.toContain('access-1')
  })

  it('uses the invalid state without stale data when ensure returns no managed key', async () => {
    const exchange = await signInWithKtIdentity(config, options())
    await signInCurrentOrcaProfileWithCode(userDataPath, config, exchange)
    const account = new OrcaAccountService({
      openBrowser: async () => undefined,
      userDataPath: () => userDataPath
    })
    walletMode = 'unsupported'
    ensureMode = 'invalid'

    const result = await account.wallet()

    expect(result).toEqual({ status: 'invalid' })
    expect(JSON.stringify(result)).not.toContain(managedRelayKey)
  })

  it('does not query NewAPI for an official Orca account backend', async () => {
    const exchange = await signInWithKtIdentity(config, options())
    await signInCurrentOrcaProfileWithCode(userDataPath, config, exchange)
    const account = new OrcaAccountService({
      openBrowser: async () => undefined,
      userDataPath: () => userDataPath
    })
    vi.stubEnv('ORCA_ACCOUNT_BACKEND', 'orca-cloud')
    vi.stubEnv('ORCA_CLOUD_API_URL', config.apiBaseUrl)
    vi.stubEnv('ORCA_CLOUD_CLIENT_ID', 'orca-desktop')

    await expect(account.wallet()).resolves.toEqual({ status: 'unavailable' })
    expect(walletRequests).toEqual([])
  })

  it('refreshes an expired access token before revoking the bound device', async () => {
    const session = await signInWithKtIdentity(config, options())
    rejectInitialRevocation = true
    await revokeKtIdentitySession(config, session)
    expect(revocationAccessTokens).toEqual(['Bearer access-1', 'Bearer access-refreshed'])
    expect(revokedDeviceIds).toEqual(['device-1'])
  })
})
