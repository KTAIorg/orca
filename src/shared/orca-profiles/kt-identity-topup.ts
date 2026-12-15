export const KT_IDENTITY_TOPUP_METHOD_NAMES = ['alipay', 'wechat_pay'] as const

export type KtIdentityTopupMethodName = (typeof KT_IDENTITY_TOPUP_METHOD_NAMES)[number]

export type KtIdentityTopupMethod = {
  name: string
  type: KtIdentityTopupMethodName
}

export type KtIdentityTopupInfo = {
  enabled: boolean
  methods: KtIdentityTopupMethod[]
  minTopup: number
  maxTopup: number
  amountOptions: number[]
}

export type CreateKtIdentityTopupArgs = {
  amount: number
  method: KtIdentityTopupMethodName
}

export type KtIdentityCreatedTopup = {
  orderId: string
  amount: number
  requested: number
  status: string
}

export type KtIdentityTopupStatus = {
  orderId: string
  status: string
  paidAt: string | null
  localStatus: string
  settled: boolean
}

export type KtIdentityTopupStatusArgs = {
  orderId: string
}

export type KtIdentityTopupFailure = {
  status: 'unavailable' | 'reconnect-required' | 'offline' | 'invalid'
}

export type KtIdentityTopupInfoResult =
  | { status: 'ok'; info: KtIdentityTopupInfo }
  | KtIdentityTopupFailure

export type CreateKtIdentityTopupResult =
  | { status: 'ok'; order: KtIdentityCreatedTopup }
  | KtIdentityTopupFailure

export type KtIdentityTopupStatusResult =
  | { status: 'ok'; order: KtIdentityTopupStatus }
  | KtIdentityTopupFailure

export type NormalizedKtIdentityTopupCreateResponse = {
  order: KtIdentityCreatedTopup
  cashierUrl: string
}

function invalid(): never {
  throw new Error('invalid_kt_identity_topup')
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function responseData(value: unknown): Record<string, unknown> {
  const root = record(value)
  if (root.success === false) {
    invalid()
  }
  return record(root.data ?? root)
}

function requiredBoolean(value: unknown): boolean {
  return typeof value === 'boolean' ? value : invalid()
}

function requiredInteger(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : invalid()
}

function requiredAmount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : invalid()
}

function requiredString(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value : invalid()
}

function isMethodName(value: unknown): value is KtIdentityTopupMethodName {
  return KT_IDENTITY_TOPUP_METHOD_NAMES.some((name) => name === value)
}

export function normalizeKtIdentityTopupInfoResponse(value: unknown): KtIdentityTopupInfo {
  const data = responseData(value)
  const rawMethods = data.methods
  if (!Array.isArray(rawMethods)) {
    invalid()
  }
  const methods: KtIdentityTopupMethod[] = []
  const seen = new Set<KtIdentityTopupMethodName>()
  for (const rawMethod of rawMethods) {
    const method = record(rawMethod)
    if (!isMethodName(method.type)) {
      continue
    }
    if (seen.has(method.type)) {
      invalid()
    }
    seen.add(method.type)
    methods.push({ name: requiredString(method.name).trim(), type: method.type })
  }
  const minTopup = requiredInteger(data.min_topup)
  const maxTopup = requiredInteger(data.max_topup)
  if (minTopup > maxTopup || !Array.isArray(data.amount_options)) {
    invalid()
  }
  const amountOptions = data.amount_options.map(requiredInteger)
  if (
    amountOptions.some((amount) => amount < minTopup || amount > maxTopup) ||
    new Set(amountOptions).size !== amountOptions.length
  ) {
    invalid()
  }
  return {
    enabled: requiredBoolean(data.enabled),
    methods,
    minTopup,
    maxTopup,
    amountOptions
  }
}

export function createKtIdentityTopupArgsFromUnknown(value: unknown): CreateKtIdentityTopupArgs {
  const args = record(value)
  if (!isMethodName(args.method)) {
    invalid()
  }
  return { amount: requiredInteger(args.amount), method: args.method }
}

export function validateKtIdentityTopupArgs(
  info: KtIdentityTopupInfo,
  value: unknown
): CreateKtIdentityTopupArgs {
  const args = createKtIdentityTopupArgsFromUnknown(value)
  if (
    args.amount < info.minTopup ||
    args.amount > info.maxTopup ||
    !info.methods.some((method) => method.type === args.method)
  ) {
    invalid()
  }
  return args
}

export function normalizeKtIdentityTopupCreateResponse(
  value: unknown
): NormalizedKtIdentityTopupCreateResponse {
  const data = responseData(value)
  return {
    order: {
      orderId: requiredString(data.order_id),
      amount: requiredAmount(data.amount),
      requested: requiredInteger(data.requested),
      status: requiredString(data.status)
    },
    cashierUrl: requiredString(data.cashier_url)
  }
}

export function ktIdentityTopupStatusArgsFromUnknown(value: unknown): KtIdentityTopupStatusArgs {
  return { orderId: requiredString(record(value).orderId).trim() }
}

export function normalizeKtIdentityTopupStatusResponse(value: unknown): KtIdentityTopupStatus {
  const data = responseData(value)
  if (data.paid_at !== null && typeof data.paid_at !== 'string') {
    invalid()
  }
  return {
    orderId: requiredString(data.order_id),
    status: requiredString(data.status),
    paidAt: data.paid_at,
    localStatus: requiredString(data.local_status),
    settled: requiredBoolean(data.settled)
  }
}

export function isKtIdentityTopupSuccessful(
  order: Pick<KtIdentityTopupStatus, 'localStatus'>
): boolean {
  return order.localStatus === 'success'
}
