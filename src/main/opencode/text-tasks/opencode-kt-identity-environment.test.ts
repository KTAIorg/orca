import { describe, expect, it } from 'vitest'
import { buildKtIdentityOpenCodeEnvironment } from './opencode-kt-identity-environment'

const model = { providerID: 'orca-kt', modelID: 'kimi-k2.5' }
const access = { accessToken: 'fresh-human-token', newApiBaseUrl: 'https://ktapi.cc/' }

function build(env: NodeJS.ProcessEnv = {}) {
  return buildKtIdentityOpenCodeEnvironment({
    env,
    model,
    userDataPath: '/user-data',
    readAccess: async () => access
  })
}

describe('KT Identity OpenCode environment', () => {
  it('merges the selected provider without discarding config or serializing either token', async () => {
    const environment = await build({
      ORCA_KT_IDENTITY_ACCESS_TOKEN: 'inherited-service-token',
      OPENCODE_AUTH_CONTENT: '',
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        theme: 'existing',
        provider: { other: { options: { baseURL: 'https://other.example/v1' } } }
      })
    })
    const serialized = environment.OPENCODE_CONFIG_CONTENT!
    const config = JSON.parse(serialized)
    expect(config.theme).toBe('existing')
    expect(config.provider.other).toEqual({ options: { baseURL: 'https://other.example/v1' } })
    expect(config.provider['orca-kt']).toEqual({
      npm: '@ai-sdk/openai-compatible',
      name: 'KT Identity',
      options: {
        baseURL: 'https://ktapi.cc/v1',
        apiKey: '{env:ORCA_KT_IDENTITY_ACCESS_TOKEN}',
        headers: { 'X-Kito-Token-Name': 'orca' }
      },
      models: { 'kimi-k2.5': {} }
    })
    expect(serialized).not.toContain(access.accessToken)
    expect(serialized).not.toContain('inherited-service-token')
    expect(environment.ORCA_KT_IDENTITY_ACCESS_TOKEN).toBe(access.accessToken)
    expect(environment.OPENCODE_AUTH_CONTENT).toBeUndefined()
  })

  it('does not fall back to an inherited token when no current human access exists', async () => {
    await expect(
      buildKtIdentityOpenCodeEnvironment({
        env: { ORCA_KT_IDENTITY_ACCESS_TOKEN: 'inherited-service-token' },
        model,
        userDataPath: '/user-data',
        readAccess: async () => null
      })
    ).rejects.toThrow('current human sign-in')
  })

  it.each([
    ['malformed config', { OPENCODE_CONFIG_CONTENT: '{not-json' }],
    ['a conflicting provider', { OPENCODE_CONFIG_CONTENT: '{"provider":{"orca-kt":{}}}' }],
    ['inherited auth content', { OPENCODE_AUTH_CONTENT: '{"orca-kt":"service-token"}' }]
  ])('fails closed on %s', async (_name, env) => {
    await expect(build(env)).rejects.toThrow()
  })
})
