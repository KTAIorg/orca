import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useMountedRef } from '@/hooks/useMountedRef'
import {
  KT_IDENTITY_TOPUP_METHOD_NAMES,
  type KtIdentityCreatedTopup,
  type KtIdentityTopupFailure,
  type KtIdentityTopupInfoResult,
  type KtIdentityTopupMethodName
} from '../../../../../../shared/orca-profiles/kt-identity-topup'
import { KtTopupError, KtTopupOrderView, type KtTopupOrderPhase } from './KtTopupOrderView'
import { useKtTopupStatus } from './useKtTopupStatus'

function isKtIdentityTopupMethodName(value: string): value is KtIdentityTopupMethodName {
  return KT_IDENTITY_TOPUP_METHOD_NAMES.some((name) => name === value)
}

type InfoView = { status: 'loading' } | KtIdentityTopupInfoResult
type OrderPhase = KtTopupOrderPhase

function validAmount(value: string, min: number, max: number): number | null {
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) {
    return null
  }
  const amount = Number(trimmed)
  return Number.isSafeInteger(amount) && amount >= min && amount <= max ? amount : null
}

export function KtTopupDialog({
  open,
  onOpenChange,
  onSettled
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSettled: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const amountId = useId()
  const methodId = useId()
  const mountedRef = useMountedRef()
  const infoRequestRef = useRef(0)
  const createInFlightRef = useRef(false)
  const [infoView, setInfoView] = useState<InfoView>({ status: 'loading' })
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<KtIdentityTopupMethodName | ''>('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<KtIdentityTopupFailure['status'] | null>(null)
  const [order, setOrder] = useState<KtIdentityCreatedTopup | null>(null)
  const [orderStartedAt, setOrderStartedAt] = useState(0)
  const [phase, setPhase] = useState<OrderPhase>('pending')

  const loadInfo = useCallback(async (): Promise<void> => {
    const request = ++infoRequestRef.current
    setInfoView({ status: 'loading' })
    setCreateError(null)
    try {
      const result = await window.api.orcaProfiles.ktTopupInfo()
      if (infoRequestRef.current !== request) {
        return
      }
      setInfoView(result)
      if (result.status === 'ok') {
        setAmount((current) =>
          validAmount(current, result.info.minTopup, result.info.maxTopup) !== null
            ? current
            : String(result.info.amountOptions[0] ?? result.info.minTopup)
        )
        setMethod((current) =>
          result.info.methods.some((item) => item.type === current)
            ? current
            : (result.info.methods[0]?.type ?? '')
        )
      }
    } catch {
      if (infoRequestRef.current === request) {
        setInfoView({ status: 'offline' })
      }
    }
  }, [])

  useEffect(() => {
    if (!open) {
      return
    }
    setOrder(null)
    setPhase('pending')
    setCreating(false)
    setAmount('')
    setMethod('')
    createInFlightRef.current = false
    void loadInfo()
    return () => {
      infoRequestRef.current += 1
    }
  }, [loadInfo, open])

  const checking = useKtTopupStatus({
    open,
    orderId: order?.orderId,
    startedAt: orderStartedAt,
    phase,
    setPhase,
    onSettled
  })

  const info = infoView.status === 'ok' ? infoView.info : null
  const parsedAmount = info ? validAmount(amount, info.minTopup, info.maxTopup) : null
  const disabled = creating || !info?.enabled
  const canSubmit = Boolean(
    info?.enabled && info.methods.length > 0 && method && parsedAmount !== null && !creating
  )
  const money = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0
  })

  const createOrder = async (): Promise<void> => {
    if (!info || !method || parsedAmount === null || createInFlightRef.current || !info.enabled) {
      return
    }
    createInFlightRef.current = true
    setCreating(true)
    setCreateError(null)
    try {
      const result = await window.api.orcaProfiles.createKtTopup({
        amount: parsedAmount,
        method
      })
      if (!mountedRef.current) {
        return
      }
      if (result.status !== 'ok') {
        setCreateError(result.status)
        return
      }
      setOrderStartedAt(Date.now())
      setOrder(result.order)
      setPhase('pending')
    } catch {
      if (mountedRef.current) {
        setCreateError('offline')
      }
    } finally {
      createInFlightRef.current = false
      if (mountedRef.current) {
        setCreating(false)
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !creating && onOpenChange(next)}>
      <DialogContent size="form" scrollable busy={creating}>
        <DialogHeader>
          <DialogTitle>
            {t('auto.components.settings.orcaAccount.topupTitle', 'Top up KT Wallet')}
          </DialogTitle>
          <DialogDescription>
            {order
              ? t(
                  'auto.components.settings.orcaAccount.topupOrderDescription',
                  'Your order was created and checkout opened in your system browser.'
                )
              : t(
                  'auto.components.settings.orcaAccount.topupDescription',
                  'Choose an amount and payment method. Checkout opens in your system browser.'
                )}
          </DialogDescription>
        </DialogHeader>

        {order ? (
          <KtTopupOrderView
            order={order}
            phase={phase}
            checking={checking}
            onClose={() => onOpenChange(false)}
          />
        ) : infoView.status === 'loading' ? (
          <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <LoadingSpinner className="size-4" />
            {t('auto.components.settings.orcaAccount.topupLoading', 'Loading topup options…')}
          </div>
        ) : infoView.status !== 'ok' ? (
          <>
            <KtTopupError status={infoView.status} />
            <DialogFooter>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                {t('auto.components.settings.orcaAccount.topupClose', 'Close')}
              </Button>
              <Button variant="outline" onClick={() => void loadInfo()}>
                {t('auto.components.settings.orcaAccount.topupRetry', 'Try again')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="space-y-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              void createOrder()
            }}
          >
            <div className="space-y-2">
              <Label variant="dialog-field">
                {t('auto.components.settings.orcaAccount.topupAmountOptions', 'Amount')}
              </Label>
              <div className="flex flex-wrap gap-2">
                {infoView.info.amountOptions.map((option) => (
                  <Button
                    key={option}
                    type="button"
                    variant={amount === String(option) ? 'secondary' : 'outline'}
                    size="sm"
                    disabled={disabled}
                    aria-pressed={amount === String(option)}
                    onClick={() => {
                      setAmount(String(option))
                      setCreateError(null)
                    }}
                  >
                    {money.format(option)}
                  </Button>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor={amountId} variant="dialog-field">
                {t('auto.components.settings.orcaAccount.topupCustomAmount', 'Custom amount')}
              </Label>
              <Input
                id={amountId}
                type="number"
                inputMode="numeric"
                min={infoView.info.minTopup}
                max={infoView.info.maxTopup}
                step={1}
                value={amount}
                disabled={disabled}
                aria-invalid={parsedAmount === null}
                onChange={(event) => {
                  setAmount(event.target.value)
                  setCreateError(null)
                }}
              />
              <p className="text-xs text-muted-foreground">
                {parsedAmount === null
                  ? t(
                      'auto.components.settings.orcaAccount.topupAmountInvalid',
                      'Enter a whole-dollar amount from {{min}} to {{max}}.',
                      { min: infoView.info.minTopup, max: infoView.info.maxTopup }
                    )
                  : t(
                      'auto.components.settings.orcaAccount.topupAmountRange',
                      'Whole dollars only · Minimum {{min}} · Maximum {{max}}',
                      {
                        min: money.format(infoView.info.minTopup),
                        max: money.format(infoView.info.maxTopup)
                      }
                    )}
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor={methodId} variant="dialog-field">
                {t('auto.components.settings.orcaAccount.topupMethod', 'Payment method')}
              </Label>
              <Select
                value={method}
                disabled={disabled || infoView.info.methods.length === 0}
                onValueChange={(value) => {
                  if (isKtIdentityTopupMethodName(value)) {
                    setMethod(value)
                    setCreateError(null)
                  }
                }}
              >
                <SelectTrigger id={methodId} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {infoView.info.methods.map((item) => (
                    <SelectItem key={item.type} value={item.type}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {infoView.info.methods.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t(
                    'auto.components.settings.orcaAccount.topupNoMethods',
                    'No payment methods are available for this account.'
                  )}
                </p>
              ) : null}
            </div>
            {!infoView.info.enabled ? (
              <p className="text-sm text-muted-foreground" role="status">
                {t(
                  'auto.components.settings.orcaAccount.topupDisabled',
                  'Topups are currently disabled for this account.'
                )}
              </p>
            ) : null}
            {createError ? <KtTopupError status={createError} /> : null}
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                disabled={creating}
                onClick={() => onOpenChange(false)}
              >
                {t('auto.components.settings.orcaAccount.topupCancel', 'Cancel')}
              </Button>
              <Button type="submit" disabled={!canSubmit}>
                {creating && <LoadingSpinner className="size-4" />}
                {creating
                  ? t('auto.components.settings.orcaAccount.topupCreating', 'Opening checkout…')
                  : t('auto.components.settings.orcaAccount.topupSubmit', 'Top up')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
