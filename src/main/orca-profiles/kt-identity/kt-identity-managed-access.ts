import { postJson } from '../cloud-auth/cloud-json-request'
import { OrcaCloudRequestError } from '../cloud-auth/orca-cloud-request-error'

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function managedRelayKey(value: unknown): string {
  const root = record(value)
  const data = record(root.data)
  for (const candidate of [
    root.key,
    root.token,
    root.access_token,
    root.api_key,
    data.key,
    data.token,
    data.access_token,
    data.api_key
  ]) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim()
    }
  }
  throw new Error('invalid_kt_managed_access')
}

export function shouldUseManagedAccessFallback(error: unknown): boolean {
  return error instanceof OrcaCloudRequestError && [401, 403, 404, 503].includes(error.statusCode)
}

export async function ensureManagedRelayKey(
  baseUrl: string,
  identityToken: string
): Promise<string> {
  const response = await postJson<unknown>(
    new URL('/api/iam/token/ensure', `${baseUrl}/`).toString(),
    { name: 'orca' },
    { accessToken: identityToken }
  )
  return managedRelayKey(response)
}
