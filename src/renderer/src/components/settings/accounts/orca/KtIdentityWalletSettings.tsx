import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { SettingsSubsectionHeader } from '@/components/settings/form-controls/SettingsFormControls'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type {
  KtIdentityWalletResult,
  KtIdentityWallet
} from '../../../../../../shared/orca-profiles/kt-identity-wallet'
import type { KtIdentityModelProbeResult } from '../../../../../../shared/orca-profiles/kt-identity-model-probe'
import { KtTopupDialog } from './KtTopupDialog'

export type KtIdentityWalletViewState = KtIdentityWalletResult | { status: 'loading' }
export type KtModelProbeViewState = { status: 'idle' | 'loading' } | KtIdentityModelProbeResult

function ModelProbeMessage({ view }: { view: KtModelProbeViewState }): React.JSX.Element | null {
  const t = useTranslate()
  if (view.status === 'idle') {
    return null
  }
  if (view.status === 'loading') {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <LoadingSpinner className="size-4" />
        {t('auto.components.settings.orcaAccount.modelProbeLoading', 'Testing KT model…')}
      </div>
    )
  }
  if (view.status === 'success') {
    return (
      <p className="text-sm text-muted-foreground wrap-anywhere">
        {t('auto.components.settings.orcaAccount.modelProbeSuccess', '{{model}}: {{content}}', {
          model: view.model,
          content: view.content
        })}
      </p>
    )
  }
  if (view.status === 'error') {
    const message = {
      'invalid-session': t(
        'auto.components.settings.orcaAccount.modelProbeReconnect',
        'Your KT session expired. Sign in again to test a model.'
      ),
      'no-model': t(
        'auto.components.settings.orcaAccount.modelProbeNoModel',
        'No allowed KT model is available for this account.'
      ),
      offline: t(
        'auto.components.settings.orcaAccount.modelProbeOffline',
        'The KT model service can’t be reached. Check your connection and try again.'
      ),
      invalid: t(
        'auto.components.settings.orcaAccount.modelProbeInvalid',
        'The KT model service returned an invalid response. Try again.'
      )
    }[view.reason]
    return <p className="text-sm text-muted-foreground">{message}</p>
  }
  return null
}

function WalletContent({
  view,
  locale
}: {
  view: KtIdentityWalletViewState
  locale: string
}): React.JSX.Element {
  const t = useTranslate()
  if (view.status === 'loading') {
    return (
      <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
        <LoadingSpinner className="size-4" />
        {t('auto.components.settings.orcaAccount.walletLoading', 'Loading KT Wallet…')}
      </div>
    )
  }
  if (view.status !== 'ok') {
    const message = {
      'reconnect-required': t(
        'auto.components.settings.orcaAccount.walletReconnect',
        'Your KT session expired. Sign in again to view your wallet.'
      ),
      offline: t(
        'auto.components.settings.orcaAccount.walletOffline',
        'KT Wallet can’t be reached. Check your connection and try again.'
      ),
      invalid: t(
        'auto.components.settings.orcaAccount.walletInvalid',
        'KT Wallet returned invalid data. Try again.'
      ),
      unavailable: t(
        'auto.components.settings.orcaAccount.walletUnavailable',
        'KT Wallet is not available for this account.'
      )
    }[view.status]
    return <p className="py-3 text-sm text-muted-foreground">{message}</p>
  }
  return <WalletData wallet={view.wallet} locale={locale} />
}

function WalletData({ wallet, locale }: { wallet: KtIdentityWallet; locale: string }) {
  const t = useTranslate()
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' })
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <div className="space-y-4 py-3">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">
            {t('auto.components.settings.orcaAccount.walletBalance', 'Balance')}
          </p>
          <p className="text-lg font-semibold tabular-nums">{money.format(wallet.balanceUsd)}</p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">
            {t('auto.components.settings.orcaAccount.walletUsed', 'Used quota')}
          </p>
          <p className="text-lg font-semibold tabular-nums">{money.format(wallet.usedUsd)}</p>
        </div>
      </div>
      <div className="space-y-2 border-t border-border/60 pt-3">
        <p className="text-xs font-medium text-muted-foreground">
          {t('auto.components.settings.orcaAccount.walletTopups', 'Recent topups')}
        </p>
        {wallet.recentTopups.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t('auto.components.settings.orcaAccount.walletEmpty', 'No recent topups.')}
          </p>
        ) : (
          <div className="space-y-2">
            {wallet.recentTopups.map((topup) => (
              <div
                key={topup.tradeNo}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm"
              >
                <span className="font-medium tabular-nums">{money.format(topup.amountUsd)}</span>
                <span className="text-xs text-muted-foreground">
                  {date.format(new Date(topup.createdAt))}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function KtIdentityWalletView({
  view,
  onRefresh,
  onTopup,
  probe
}: {
  view: KtIdentityWalletViewState
  onRefresh: () => void
  onTopup: () => void
  probe: { state: KtModelProbeViewState; onTest: () => void }
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const loading = view.status === 'loading'
  const probing = probe.state.status === 'loading'
  return (
    <section className="space-y-3" aria-live="polite">
      <SettingsSubsectionHeader
        title={t('auto.components.settings.orcaAccount.walletTitle', 'KT Wallet')}
        description={t(
          'auto.components.settings.orcaAccount.walletDescription',
          'Balance, usage, and recent topups from your KT account.'
        )}
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={probing}
              onClick={probe.onTest}
            >
              {probing && <LoadingSpinner className="size-4" />}
              {t('auto.components.settings.orcaAccount.modelProbeAction', 'Test KT model')}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onTopup}>
              {t('auto.components.settings.orcaAccount.topupAction', 'Top up')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={onRefresh}
            >
              {loading ? <LoadingSpinner className="size-4" /> : <RefreshCw />}
              {t('auto.components.settings.orcaAccount.walletRefresh', 'Refresh')}
            </Button>
          </div>
        }
      />
      <WalletContent view={view} locale={locale} />
      <ModelProbeMessage view={probe.state} />
    </section>
  )
}

export function KtIdentityWalletSettings(): React.JSX.Element {
  const [view, setView] = useState<KtIdentityWalletViewState>({ status: 'loading' })
  const [probe, setProbe] = useState<KtModelProbeViewState>({ status: 'idle' })
  const [topupOpen, setTopupOpen] = useState(false)
  const generation = useRef(0)
  const probeGeneration = useRef(0)
  const refresh = useCallback(async (): Promise<void> => {
    const current = ++generation.current
    setView({ status: 'loading' })
    try {
      const result = await window.api.orcaProfiles.wallet()
      if (generation.current === current) {
        setView(result)
      }
    } catch {
      if (generation.current === current) {
        setView({ status: 'offline' })
      }
    }
  }, [])
  const testModel = useCallback(async (): Promise<void> => {
    const current = ++probeGeneration.current
    setProbe({ status: 'loading' })
    try {
      const result = await window.api.orcaProfiles.testKtModel()
      if (probeGeneration.current === current) {
        setProbe(result)
      }
    } catch {
      if (probeGeneration.current === current) {
        setProbe({ status: 'error', reason: 'offline' })
      }
    }
  }, [])
  const handleTopupSettled = useCallback((): void => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    void refresh()
    return () => {
      generation.current += 1
      probeGeneration.current += 1
    }
  }, [refresh])

  return (
    <>
      <KtIdentityWalletView
        view={view}
        onRefresh={() => void refresh()}
        onTopup={() => setTopupOpen(true)}
        probe={{ state: probe, onTest: () => void testModel() }}
      />
      {topupOpen ? (
        <KtTopupDialog open onOpenChange={setTopupOpen} onSettled={handleTopupSettled} />
      ) : null}
    </>
  )
}
