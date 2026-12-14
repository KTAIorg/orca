import { defineFixture } from '../../../../component-fixtures/component-fixture'
import type { KtIdentityWallet } from '../../../../../../shared/orca-profiles/kt-identity-wallet'
import {
  KtIdentityWalletView,
  type KtIdentityWalletViewState,
  type KtModelProbeViewState
} from './KtIdentityWalletSettings'

const noop = (): void => {}
const wallet: KtIdentityWallet = {
  balanceUsd: 25,
  usedUsd: 7.5,
  recentTopups: [
    { tradeNo: 'fixture-topup-1', amountUsd: 20, createdAt: Date.UTC(2026, 0, 3, 9, 30) },
    { tradeNo: 'fixture-topup-2', amountUsd: 5, createdAt: Date.UTC(2026, 0, 1, 16, 45) }
  ],
  fetchedAt: Date.UTC(2026, 0, 3, 10, 0)
}

function fixture(
  view: KtIdentityWalletViewState,
  probe: KtModelProbeViewState = { status: 'idle' }
) {
  return () => (
    <KtIdentityWalletView view={view} onRefresh={noop} probe={{ state: probe, onTest: noop }} />
  )
}

export const loaded = defineFixture({ width: 640, render: fixture({ status: 'ok', wallet }) })
export const empty = defineFixture({
  width: 640,
  render: fixture({ status: 'ok', wallet: { ...wallet, recentTopups: [] } })
})
export const loading = defineFixture({ width: 640, render: fixture({ status: 'loading' }) })
export const offline = defineFixture({ width: 640, render: fixture({ status: 'offline' }) })
export const revoked = defineFixture({
  width: 640,
  render: fixture({ status: 'reconnect-required' })
})
export const invalid = defineFixture({ width: 640, render: fixture({ status: 'invalid' }) })
export const probeLoading = defineFixture({
  width: 640,
  render: fixture({ status: 'ok', wallet }, { status: 'loading' })
})
export const probeSuccess = defineFixture({
  width: 640,
  render: fixture(
    { status: 'ok', wallet },
    { status: 'success', model: 'kimi-k2.5', content: 'KT model connection OK' }
  )
})
export const probeFailure = defineFixture({
  width: 640,
  render: fixture({ status: 'ok', wallet }, { status: 'error', reason: 'offline' })
})
