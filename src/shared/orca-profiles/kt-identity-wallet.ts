export type KtIdentityTopup = {
  tradeNo: string
  amountUsd: number
  createdAt: number
}

export type KtIdentityWallet = {
  balanceUsd: number
  usedUsd: number
  recentTopups: KtIdentityTopup[]
  fetchedAt: number
}

export type KtIdentityWalletResult =
  | { status: 'ok'; wallet: KtIdentityWallet }
  | { status: 'unavailable' | 'reconnect-required' | 'offline' | 'invalid' }

const QUOTA_PER_USD = 500_000

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function responseData(value: unknown): Record<string, unknown> {
  const root = record(value)
  if (root.success === false) {
    throw new Error('invalid_kt_identity_wallet')
  }
  return record(root.data ?? root)
}

function numberField(recordValue: Record<string, unknown>, names: string[]): number | undefined {
  for (const name of names) {
    const value = recordValue[name]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      return value
    }
  }
  return undefined
}

function requiredNumber(recordValue: Record<string, unknown>, names: string[]): number {
  const value = numberField(recordValue, names)
  if (value === undefined) {
    throw new Error('invalid_kt_identity_wallet')
  }
  return value
}

function timestamp(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 1_000_000_000_000 ? value * 1000 : value
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed
    }
  }
  throw new Error('invalid_kt_identity_wallet')
}

function normalizeTopup(value: unknown): KtIdentityTopup {
  const item = record(value)
  const quota = numberField(item, ['quota', 'amount_quota', 'amountQuota'])
  const amountUsd =
    quota === undefined
      ? requiredNumber(item, ['usd', 'amount_usd', 'amountUsd', 'amount'])
      : quota / QUOTA_PER_USD
  const createdAt = timestamp(
    item.complete_time ||
      item.create_time ||
      item.created_at ||
      item.createdAt ||
      item.timestamp ||
      item.time
  )
  const tradeNo = item.trade_no ?? item.tradeNo ?? item.id
  return {
    tradeNo:
      typeof tradeNo === 'string' && tradeNo.trim()
        ? tradeNo.trim()
        : typeof tradeNo === 'number' && Number.isFinite(tradeNo)
          ? String(tradeNo)
          : `${createdAt}:${amountUsd}`,
    amountUsd,
    createdAt
  }
}

function normalizeTopups(values: unknown[]): KtIdentityTopup[] {
  const occurrences = new Map<string, number>()
  return values
    .filter((value) => record(value).status === 'success')
    .slice(0, 5)
    .map((value) => {
      const topup = normalizeTopup(value)
      const occurrence = (occurrences.get(topup.tradeNo) ?? 0) + 1
      occurrences.set(topup.tradeNo, occurrence)
      return occurrence === 1 ? topup : { ...topup, tradeNo: `${topup.tradeNo}#${occurrence}` }
    })
}

export function normalizeKtIdentityWallet(
  usageResponse: unknown,
  summaryResponse: unknown
): KtIdentityWallet {
  const usage = responseData(usageResponse)
  const summary = responseData(summaryResponse)
  const balanceQuota = requiredNumber(usage, [
    'remain_quota',
    'remainQuota',
    'remaining_quota',
    'remainingQuota',
    'quota',
    'balance_quota',
    'balanceQuota'
  ])
  const usedQuota = requiredNumber(usage, ['used_quota', 'usedQuota'])
  const rawTopups =
    summary.recent_topups ?? summary.recentTopups ?? summary.topups ?? summary.items ?? []
  if (rawTopups !== null && !Array.isArray(rawTopups)) {
    throw new Error('invalid_kt_identity_wallet')
  }
  return {
    balanceUsd: balanceQuota / QUOTA_PER_USD,
    usedUsd: usedQuota / QUOTA_PER_USD,
    recentTopups: normalizeTopups(rawTopups ?? []),
    fetchedAt: Date.now()
  }
}
