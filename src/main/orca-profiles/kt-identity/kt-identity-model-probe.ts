import type { KtIdentityModelProbeResult } from '../../../shared/orca-profiles/kt-identity-model-probe'
import { cleanCloudServiceOrigin } from '../../../shared/network/cloud-service-url'
import { getJson, postJson } from '../cloud-auth/cloud-json-request'
import { OrcaCloudRequestError } from '../cloud-auth/orca-cloud-request-error'
import { isPackagedOrcaBuild } from '../cloud-auth/profile-cloud-auth-config'
import {
  readCurrentKtIdentityHumanAccess,
  type KtIdentityHumanAccess
} from './kt-identity-human-access'
import { ensureManagedRelayKey, shouldUseManagedAccessFallback } from './kt-identity-managed-access'

const PREFERRED_MODELS = [
  'kimi-k2.5',
  'gpt-4o-mini',
  'gpt-5.4-mini',
  'deepseek-chat',
  'gemini-2.5-flash'
] as const
const MAX_CONTENT_LENGTH = 2_000

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function selectModel(value: unknown): string | undefined {
  const models = record(value).data
  if (!Array.isArray(models)) {
    return undefined
  }
  const available = new Set<string>()
  for (const model of models) {
    const id = record(model).id
    if (typeof id === 'string' && id.trim() && id.trim() !== 'service:orca-prod') {
      available.add(id.trim())
    }
  }
  for (const preferred of PREFERRED_MODELS) {
    if (available.has(preferred)) {
      return preferred
    }
  }
  return [...available].sort()[0]
}

function completionContent(value: unknown): string {
  const choices = record(value).choices
  const content = Array.isArray(choices) ? record(record(choices[0]).message).content : undefined
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('invalid_kt_model_probe')
  }
  return content.trim().slice(0, MAX_CONTENT_LENGTH)
}

function failure(error: unknown, model?: string): KtIdentityModelProbeResult {
  if (error instanceof OrcaCloudRequestError) {
    return {
      status: 'error',
      reason: error.statusCode === 401 || error.statusCode === 403 ? 'invalid-session' : 'offline',
      ...(model ? { model } : {})
    }
  }
  if (
    error instanceof SyntaxError ||
    (error instanceof Error &&
      (error.message === 'invalid_kt_model_probe' || error.message === 'invalid_kt_managed_access'))
  ) {
    return { status: 'error', reason: 'invalid', ...(model ? { model } : {}) }
  }
  return { status: 'error', reason: 'offline', ...(model ? { model } : {}) }
}

export async function testCurrentKtIdentityModel(
  userDataPath: string,
  readAccess: (
    path: string
  ) => Promise<KtIdentityHumanAccess | null> = readCurrentKtIdentityHumanAccess
): Promise<KtIdentityModelProbeResult> {
  let access: KtIdentityHumanAccess | null
  try {
    access = await readAccess(userDataPath)
  } catch {
    return { status: 'error', reason: 'invalid-session' }
  }
  const baseUrl = access
    ? cleanCloudServiceOrigin(access.newApiBaseUrl, !isPackagedOrcaBuild())
    : null
  if (!access?.accessToken.trim() || !baseUrl) {
    return { status: 'error', reason: 'invalid-session' }
  }
  const headers = { 'X-Kito-Token-Name': 'orca' }
  const endpoint = (path: string): string => new URL(path, `${baseUrl}/`).toString()
  let selectedModel: string | undefined
  const probe = async (accessToken: string): Promise<KtIdentityModelProbeResult> => {
    const models = await getJson(endpoint('/v1/models'), { accessToken, headers })
    const model = selectModel(models)
    if (!model) {
      return { status: 'error', reason: 'no-model' }
    }
    selectedModel = model
    const completion = await postJson<unknown>(
      endpoint('/v1/chat/completions'),
      {
        model,
        messages: [{ role: 'user', content: 'Reply with exactly: KT model connection OK' }],
        stream: false,
        max_tokens: 32
      },
      { accessToken, reportHeaders: headers }
    )
    return {
      status: 'success',
      model,
      content: completionContent(completion)
    }
  }
  try {
    return await probe(access.accessToken)
  } catch (error) {
    if (!shouldUseManagedAccessFallback(error)) {
      return failure(error, selectedModel)
    }
  }
  try {
    const relayKey = await ensureManagedRelayKey(baseUrl, access.accessToken)
    return await probe(relayKey)
  } catch (error) {
    return failure(error, selectedModel)
  }
}
