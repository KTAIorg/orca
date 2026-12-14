import { mainSessionFetch } from '../../network/main-session-fetch'
import { cancelUnreadResponseBody } from '../../lib/unread-response-body'
import { OrcaCloudRequestError } from './orca-cloud-request-error'

const CLOUD_REQUEST_TIMEOUT_MS = 30_000

export type PostJsonOptions = {
  accessToken?: string
  timeoutMs?: number
  reportHeaders?: Record<string, string>
}

async function readCloudErrorCode(response: Response): Promise<string | undefined> {
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    await cancelUnreadResponseBody(response)
    return undefined
  }
  try {
    const body: unknown = await response.json()
    return body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error
      : undefined
  } catch {
    return undefined
  }
}

export async function postJson<T>(
  url: string,
  body: unknown,
  options?: PostJsonOptions
): Promise<T> {
  const response = await mainSessionFetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(options?.accessToken ? { authorization: `Bearer ${options.accessToken}` } : {}),
      ...options?.reportHeaders
    },
    body: JSON.stringify(body),
    // Redirects could leak rotating credentials; timeout bounds renderer IPC waits.
    redirect: 'error',
    signal: AbortSignal.timeout(options?.timeoutMs ?? CLOUD_REQUEST_TIMEOUT_MS)
  })
  if (!response.ok) {
    throw new OrcaCloudRequestError(response.status, await readCloudErrorCode(response))
  }
  return (await response.json()) as T
}

export async function getJson(
  url: string,
  options: { accessToken: string; headers?: Record<string, string> }
): Promise<unknown> {
  const response = await mainSessionFetch(url, {
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${options.accessToken}`,
      ...options.headers
    },
    redirect: 'error',
    signal: AbortSignal.timeout(CLOUD_REQUEST_TIMEOUT_MS)
  })
  if (!response.ok) {
    throw new OrcaCloudRequestError(response.status, await readCloudErrorCode(response))
  }
  const body: unknown = await response.json()
  return body
}
