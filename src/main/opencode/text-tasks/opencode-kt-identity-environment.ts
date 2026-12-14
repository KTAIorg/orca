import {
  readCurrentKtIdentityHumanAccess,
  type KtIdentityHumanAccess
} from '../../orca-profiles/kt-identity/kt-identity-human-access'
import { readOpenCodeInlineConfig } from '../opencode-inline-config'

const PROVIDER_ID = 'orca-kt'
const TOKEN_ENV = 'ORCA_KT_IDENTITY_ACCESS_TOKEN'
const TOKEN_ENV_REFERENCE = `{env:${TOKEN_ENV}}`

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export async function buildKtIdentityOpenCodeEnvironment(input: {
  env: NodeJS.ProcessEnv
  model: { providerID: string; modelID: string }
  userDataPath: string
  signal?: AbortSignal
  readAccess?: (userDataPath: string) => Promise<KtIdentityHumanAccess | null>
}): Promise<NodeJS.ProcessEnv> {
  if (
    input.model.providerID !== PROVIDER_ID ||
    !input.model.modelID.trim() ||
    input.model.modelID.trim() !== input.model.modelID
  ) {
    throw new Error('KT Identity requires an explicitly selected orca-kt model')
  }
  const config = readOpenCodeInlineConfig(input.env.OPENCODE_CONFIG_CONTENT)
  const providers = object(config?.provider)
  if (!config || (config.provider !== undefined && !providers)) {
    throw new Error('KT Identity cannot safely merge the inherited OpenCode config')
  }
  if (providers && Object.hasOwn(providers, PROVIDER_ID)) {
    throw new Error('KT Identity refuses ambiguous inherited OpenCode provider config')
  }
  if (input.env.OPENCODE_AUTH_CONTENT?.trim()) {
    throw new Error('KT Identity refuses inherited OpenCode auth content')
  }
  input.signal?.throwIfAborted()
  const access = await (input.readAccess ?? readCurrentKtIdentityHumanAccess)(input.userDataPath)
  input.signal?.throwIfAborted()
  if (!access?.accessToken.trim() || !access.newApiBaseUrl.trim()) {
    throw new Error('KT Identity requires a current human sign-in')
  }
  const environment = { ...input.env }
  delete environment.OPENCODE_AUTH_CONTENT
  environment.ORCA_KT_IDENTITY_ACCESS_TOKEN = access.accessToken
  environment.OPENCODE_CONFIG_CONTENT = JSON.stringify({
    ...config,
    provider: {
      ...providers,
      [PROVIDER_ID]: {
        npm: '@ai-sdk/openai-compatible',
        name: 'KT Identity',
        options: {
          baseURL: `${access.newApiBaseUrl.replace(/\/+$/, '')}/v1`,
          apiKey: TOKEN_ENV_REFERENCE,
          headers: { 'X-Kito-Token-Name': 'orca' }
        },
        models: { [input.model.modelID]: {} }
      }
    }
  })
  return environment
}
