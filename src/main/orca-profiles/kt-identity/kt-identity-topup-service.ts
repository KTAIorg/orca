import {
  createKtIdentityTopupArgsFromUnknown,
  ktIdentityTopupStatusArgsFromUnknown,
  normalizeKtIdentityTopupCreateResponse,
  normalizeKtIdentityTopupInfoResponse,
  normalizeKtIdentityTopupStatusResponse,
  validateKtIdentityTopupArgs,
  type CreateKtIdentityTopupResult,
  type KtIdentityCreatedTopup,
  type KtIdentityTopupFailure,
  type KtIdentityTopupInfoResult,
  type KtIdentityTopupStatusResult
} from '../../../shared/orca-profiles/kt-identity-topup'
import { cleanCloudServiceOrigin } from '../../../shared/network/cloud-service-url'
import { getJson, postJson } from '../cloud-auth/cloud-json-request'
import { OrcaCloudRequestError } from '../cloud-auth/orca-cloud-request-error'
import {
  getOrcaCloudAuthConfig,
  isPackagedOrcaBuild
} from '../cloud-auth/profile-cloud-auth-config'
import {
  readCurrentKtIdentityHumanAccess,
  type KtIdentityHumanAccess
} from './kt-identity-human-access'

type KtIdentityAccessReader = (userDataPath: string) => Promise<KtIdentityHumanAccess | null>

type KtIdentityTopupOutcome<T> = { status: 'ok'; value: T } | KtIdentityTopupFailure

class KtIdentityTopupUnavailableError extends Error {}

function endpoint(access: KtIdentityHumanAccess, path: string): string {
  const baseUrl = cleanCloudServiceOrigin(access.newApiBaseUrl, !isPackagedOrcaBuild())
  if (!access.accessToken.trim() || !baseUrl) {
    throw new Error('invalid_kt_identity_topup')
  }
  return new URL(path, `${baseUrl}/`).toString()
}

function requestHeaders(accessToken: string): {
  accessToken: string
  headers: Record<string, string>
} {
  return { accessToken, headers: { 'X-Kito-Token-Name': 'orca' } }
}

async function readInfo(access: KtIdentityHumanAccess) {
  const response = await getJson(
    endpoint(access, '/wallet/v1/ktpay/info'),
    requestHeaders(access.accessToken)
  )
  return normalizeKtIdentityTopupInfoResponse(response)
}

export function acceptedKtIdentityCashierUrl(
  value: unknown,
  allowLoopbackHttp: boolean
): string | null {
  if (typeof value !== 'string') {
    return null
  }
  try {
    const url = new URL(value)
    const loopbackHost =
      url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]'
    if (
      url.username ||
      url.password ||
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && allowLoopbackHttp && loopbackHost))
    ) {
      return null
    }
    return url.toString()
  } catch {
    return null
  }
}

function failure(error: unknown): KtIdentityTopupFailure {
  if (error instanceof KtIdentityTopupUnavailableError) {
    return { status: 'unavailable' }
  }
  if (error instanceof OrcaCloudRequestError) {
    if (error.statusCode === 401 || error.statusCode === 403) {
      return { status: 'reconnect-required' }
    }
    if (error.statusCode === 404) {
      return { status: 'unavailable' }
    }
    if (error.statusCode === 429 || error.statusCode >= 500) {
      return { status: 'offline' }
    }
    return { status: 'invalid' }
  }
  if (
    error instanceof SyntaxError ||
    (error instanceof Error && error.message.startsWith('invalid_kt_identity_topup'))
  ) {
    return { status: 'invalid' }
  }
  return { status: 'offline' }
}

async function withCurrentAccess<T>(
  userDataPath: string,
  readAccess: KtIdentityAccessReader,
  operation: (access: KtIdentityHumanAccess) => Promise<T>
): Promise<KtIdentityTopupOutcome<T>> {
  const configState = getOrcaCloudAuthConfig()
  if (!configState.configured || configState.config.provider !== 'kt-identity') {
    return { status: 'unavailable' }
  }
  try {
    const access = await readAccess(userDataPath)
    if (!access) {
      return { status: 'reconnect-required' }
    }
    return { status: 'ok', value: await operation(access) }
  } catch (error) {
    return failure(error)
  }
}

export async function getCurrentKtIdentityTopupInfo(
  userDataPath: string,
  readAccess: KtIdentityAccessReader = readCurrentKtIdentityHumanAccess
): Promise<KtIdentityTopupInfoResult> {
  const result = await withCurrentAccess(userDataPath, readAccess, readInfo)
  return result.status === 'ok' ? { status: 'ok', info: result.value } : result
}

export async function createCurrentKtIdentityTopup(
  userDataPath: string,
  rawArgs: unknown,
  openBrowser: (url: string) => Promise<void>,
  readAccess: KtIdentityAccessReader = readCurrentKtIdentityHumanAccess
): Promise<CreateKtIdentityTopupResult> {
  const result = await withCurrentAccess(userDataPath, readAccess, async (access) => {
    const info = await readInfo(access)
    if (!info.enabled) {
      throw new KtIdentityTopupUnavailableError()
    }
    const args = validateKtIdentityTopupArgs(info, createKtIdentityTopupArgsFromUnknown(rawArgs))
    const response = await postJson<unknown>(
      endpoint(access, '/wallet/v1/ktpay/pay'),
      { amount: args.amount, method: args.method },
      { accessToken: access.accessToken, reportHeaders: { 'X-Kito-Token-Name': 'orca' } }
    )
    const created = normalizeKtIdentityTopupCreateResponse(response)
    const cashierUrl = acceptedKtIdentityCashierUrl(created.cashierUrl, !isPackagedOrcaBuild())
    if (!cashierUrl) {
      throw new Error('invalid_kt_identity_topup_cashier_url')
    }
    await openBrowser(cashierUrl)
    const order: KtIdentityCreatedTopup = {
      orderId: created.order.orderId,
      amount: created.order.amount,
      requested: created.order.requested,
      status: created.order.status
    }
    return order
  })
  return result.status === 'ok' ? { status: 'ok', order: result.value } : result
}

export async function getCurrentKtIdentityTopupStatus(
  userDataPath: string,
  rawArgs: unknown,
  readAccess: KtIdentityAccessReader = readCurrentKtIdentityHumanAccess
): Promise<KtIdentityTopupStatusResult> {
  const result = await withCurrentAccess(userDataPath, readAccess, async (access) => {
    const args = ktIdentityTopupStatusArgsFromUnknown(rawArgs)
    const response = await getJson(
      endpoint(access, `/wallet/v1/ktpay/status/${encodeURIComponent(args.orderId)}`),
      requestHeaders(access.accessToken)
    )
    return normalizeKtIdentityTopupStatusResponse(response)
  })
  return result.status === 'ok' ? { status: 'ok', order: result.value } : result
}
