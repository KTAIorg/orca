import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { setRendererUiLanguage } from '@/i18n/i18n'
import type {
  CreateKtIdentityTopupResult,
  KtIdentityTopupInfo,
  KtIdentityTopupInfoResult,
  KtIdentityTopupStatusResult
} from '../../../../../../shared/orca-profiles/kt-identity-topup'
import { KtTopupDialog } from './KtTopupDialog'

const noop = (): void => {}
const info: KtIdentityTopupInfo = {
  enabled: true,
  methods: [
    { name: 'Alipay', type: 'alipay' },
    { name: 'WeChat Pay', type: 'wechat_pay' }
  ],
  minTopup: 5,
  maxTopup: 500,
  amountOptions: [10, 25, 50, 100]
}
const order = {
  orderId: 'fixture-topup-order-20261215',
  amount: 25,
  requested: 25,
  status: 'pending'
}
const defaultInfoResult: KtIdentityTopupInfoResult = { status: 'ok', info }
const defaultCreateResult: CreateKtIdentityTopupResult = { status: 'ok', order }
const defaultStatusResult: KtIdentityTopupStatusResult = {
  status: 'ok',
  order: { ...order, paidAt: null, localStatus: 'pending', settled: false }
}

function stubApi({
  infoResult = defaultInfoResult,
  createResult = defaultCreateResult,
  statusResult = defaultStatusResult,
  create
}: {
  infoResult?: KtIdentityTopupInfoResult
  createResult?: CreateKtIdentityTopupResult
  statusResult?: KtIdentityTopupStatusResult
  create?: () => Promise<CreateKtIdentityTopupResult>
} = {}): void {
  Object.assign(window.api.orcaProfiles, {
    ktTopupInfo: async () => infoResult,
    createKtTopup: create ?? (async () => createResult),
    ktTopupStatus: async () => statusResult
  })
}

function renderDialog(): React.JSX.Element {
  return (
    <div className="h-[560px] bg-background">
      <KtTopupDialog open onOpenChange={noop} onSettled={noop} />
    </div>
  )
}

async function english(): Promise<void> {
  await setRendererUiLanguage('en')
}

async function submit(): Promise<void> {
  await english()
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const button = document.querySelector<HTMLButtonElement>('button[type="submit"]')
    if (button && !button.disabled) {
      button.click()
      await new Promise((resolve) => setTimeout(resolve, 150))
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error('KT topup form did not become ready')
}

export const form = defineFixture({
  width: 640,
  setup: () => stubApi(),
  render: renderDialog,
  interact: english
})

export const creating = defineFixture({
  width: 640,
  setup: () =>
    stubApi({
      create: () => new Promise<CreateKtIdentityTopupResult>(() => {})
    }),
  render: renderDialog,
  interact: submit
})

export const pending = defineFixture({
  width: 640,
  setup: () => stubApi(),
  render: renderDialog,
  interact: submit
})

export const success = defineFixture({
  width: 640,
  setup: () =>
    stubApi({
      statusResult: {
        status: 'ok',
        order: {
          ...order,
          status: 'success',
          paidAt: '2026-12-15T10:00:00.000Z',
          localStatus: 'success',
          settled: true
        }
      }
    }),
  render: renderDialog,
  interact: submit
})

export const failed = defineFixture({
  width: 640,
  setup: () =>
    stubApi({
      statusResult: {
        status: 'ok',
        order: {
          ...order,
          status: 'failed',
          paidAt: null,
          localStatus: 'failed',
          settled: false
        }
      }
    }),
  render: renderDialog,
  interact: submit
})

export const disabled = defineFixture({
  width: 640,
  setup: () => stubApi({ infoResult: { status: 'ok', info: { ...info, enabled: false } } }),
  render: renderDialog,
  interact: english
})
