import { CheckCircle2, Clock3 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type {
  KtIdentityCreatedTopup,
  KtIdentityTopupFailure
} from '../../../../../../shared/orca-profiles/kt-identity-topup'

export type KtTopupOrderPhase =
  | 'pending'
  | 'success'
  | 'failed'
  | 'expired'
  | 'cancelled'
  | 'timed-out'
  | KtIdentityTopupFailure['status']

export function KtTopupError({
  status
}: {
  status: KtIdentityTopupFailure['status']
}): React.JSX.Element {
  const t = useTranslate()
  const message = {
    unavailable: t(
      'auto.components.settings.orcaAccount.topupUnavailable',
      'KT topups are not available for this account.'
    ),
    'reconnect-required': t(
      'auto.components.settings.orcaAccount.topupReconnect',
      'Your KT session expired. Sign in again to continue.'
    ),
    offline: t(
      'auto.components.settings.orcaAccount.topupOffline',
      'The KT topup service can’t be reached. Check your connection and try again.'
    ),
    invalid: t(
      'auto.components.settings.orcaAccount.topupInvalid',
      'The KT topup service returned an invalid response. Try again.'
    )
  }[status]
  return (
    <p role="alert" className="text-sm text-destructive wrap-anywhere">
      {message}
    </p>
  )
}

function OrderStatus({
  phase,
  checking
}: {
  phase: KtTopupOrderPhase
  checking: boolean
}): React.JSX.Element {
  const t = useTranslate()
  if (phase === 'pending') {
    return (
      <div className="space-y-2" role="status">
        <div className="flex items-center gap-2 text-sm">
          {checking ? <LoadingSpinner className="size-4" /> : <Clock3 className="size-4" />}
          <span className="font-medium">
            {checking
              ? t('auto.components.settings.orcaAccount.topupChecking', 'Checking payment…')
              : t('auto.components.settings.orcaAccount.topupPending', 'Waiting for payment')}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'auto.components.settings.orcaAccount.topupPollingDetail',
            'Complete payment in the system browser window that was opened. Orca checks the order every 3 seconds for up to 30 minutes.'
          )}
        </p>
      </div>
    )
  }
  if (phase === 'success') {
    return (
      <div className="flex items-start gap-2 text-status-success" role="status">
        <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
        <div className="space-y-1">
          <p className="text-sm font-medium">
            {t('auto.components.settings.orcaAccount.topupSuccess', 'Topup credited')}
          </p>
          <p className="text-xs text-muted-foreground">
            {t(
              'auto.components.settings.orcaAccount.topupSuccessDetail',
              'Payment is settled. Your KT Wallet is being refreshed.'
            )}
          </p>
        </div>
      </div>
    )
  }
  if (phase === 'failed' || phase === 'expired' || phase === 'cancelled') {
    const title = {
      failed: t('auto.components.settings.orcaAccount.topupFailed', 'Topup failed'),
      expired: t('auto.components.settings.orcaAccount.topupExpired', 'Topup expired'),
      cancelled: t('auto.components.settings.orcaAccount.topupCancelled', 'Topup cancelled')
    }[phase]
    return (
      <div className="space-y-1" role="alert">
        <p className="text-sm font-medium text-destructive">{title}</p>
        <p className="text-xs text-muted-foreground">
          {t(
            'auto.components.settings.orcaAccount.topupFailureDetail',
            'This order was not credited. Close this dialog before starting another topup.'
          )}
        </p>
      </div>
    )
  }
  if (phase === 'timed-out') {
    return (
      <div className="space-y-1" role="status">
        <p className="text-sm font-medium">
          {t('auto.components.settings.orcaAccount.topupTimedOut', 'Stopped checking payment')}
        </p>
        <p className="text-xs text-muted-foreground">
          {t(
            'auto.components.settings.orcaAccount.topupTimedOutDetail',
            'Orca stopped checking after 30 minutes. This does not cancel the order.'
          )}
        </p>
      </div>
    )
  }
  return <KtTopupError status={phase} />
}

export function KtTopupOrderView({
  order,
  phase,
  checking,
  onClose
}: {
  order: KtIdentityCreatedTopup
  phase: KtTopupOrderPhase
  checking: boolean
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const money = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0
  })
  const orderCanStillSettle = !['success', 'failed', 'expired', 'cancelled'].includes(phase)
  return (
    <>
      <div className="space-y-4">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">
            {t('auto.components.settings.orcaAccount.topupAmount', 'Amount')}
          </dt>
          <dd className="text-right font-medium tabular-nums">{money.format(order.requested)}</dd>
          <dt className="text-muted-foreground">
            {t('auto.components.settings.orcaAccount.topupOrderId', 'Order ID')}
          </dt>
          <dd className="text-right font-mono text-xs break-all">{order.orderId}</dd>
        </dl>
        <OrderStatus phase={phase} checking={checking} />
        {orderCanStillSettle ? (
          <p className="border-t border-border pt-3 text-xs text-muted-foreground">
            {t(
              'auto.components.settings.orcaAccount.topupCloseDetail',
              'Closing this dialog does not cancel the order. A later webhook can still credit it; refresh your wallet to see the update.'
            )}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          {t('auto.components.settings.orcaAccount.topupClose', 'Close')}
        </Button>
      </DialogFooter>
    </>
  )
}
