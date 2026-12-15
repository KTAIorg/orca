import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { isKtIdentityTopupSuccessful } from '../../../../../../shared/orca-profiles/kt-identity-topup'
import type { KtTopupOrderPhase } from './KtTopupOrderView'

const POLL_INTERVAL_MS = 3_000
const POLL_TIMEOUT_MS = 30 * 60 * 1_000

type KtTopupFailureStatus = 'failed' | 'expired' | 'cancelled'

function parseKtTopupFailureStatus(value: string): KtTopupFailureStatus | null {
  const normalized = value.toLowerCase()
  if (normalized === 'failed' || normalized === 'expired' || normalized === 'cancelled') {
    return normalized
  }
  return null
}

export function useKtTopupStatus({
  open,
  orderId,
  startedAt,
  phase,
  setPhase,
  onSettled
}: {
  open: boolean
  orderId?: string
  startedAt: number
  phase: KtTopupOrderPhase
  setPhase: Dispatch<SetStateAction<KtTopupOrderPhase>>
  onSettled: () => void
}): boolean {
  const [checking, setChecking] = useState(false)

  // oxlint-disable-next-line react-doctor/effect-needs-cleanup -- Cleanup clears the deadline and each re-armed poll timer.
  useEffect(() => {
    if (!open || !orderId || phase !== 'pending') {
      return
    }
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = startedAt + POLL_TIMEOUT_MS
    const deadlineTimer = setTimeout(
      () => {
        if (!cancelled) {
          setPhase('timed-out')
        }
      },
      Math.max(0, deadline - Date.now())
    )

    const schedule = (): void => {
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        setPhase('timed-out')
        return
      }
      timer = setTimeout(() => void check(), Math.min(POLL_INTERVAL_MS, remaining))
    }

    const check = async (): Promise<void> => {
      if (cancelled) {
        return
      }
      if (Date.now() >= deadline) {
        setPhase('timed-out')
        return
      }
      setChecking(true)
      try {
        const result = await window.api.orcaProfiles.ktTopupStatus({ orderId })
        if (cancelled) {
          return
        }
        if (result.status !== 'ok') {
          setPhase(result.status)
          return
        }
        if (result.order.orderId !== orderId) {
          setPhase('invalid')
          return
        }
        if (isKtIdentityTopupSuccessful(result.order)) {
          setPhase('success')
          onSettled()
          return
        }
        const failure =
          parseKtTopupFailureStatus(result.order.status) ??
          parseKtTopupFailureStatus(result.order.localStatus)
        if (failure) {
          setPhase(failure)
          return
        }
      } catch {
        if (!cancelled) {
          setPhase('offline')
        }
        return
      } finally {
        if (!cancelled) {
          setChecking(false)
        }
      }
      if (!cancelled) {
        schedule()
      }
    }

    void check()
    return () => {
      cancelled = true
      clearTimeout(deadlineTimer)
      clearTimeout(timer)
    }
  }, [onSettled, open, orderId, phase, setPhase, startedAt])

  return checking
}
