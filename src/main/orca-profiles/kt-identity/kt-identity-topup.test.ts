import { createServer, type Server } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isKtIdentityTopupSuccessful } from '../../../shared/orca-profiles/kt-identity-topup'
import {
  acceptedKtIdentityCashierUrl,
  createCurrentKtIdentityTopup,
  getCurrentKtIdentityTopupInfo,
  getCurrentKtIdentityTopupStatus
} from './kt-identity-topup-service'

const TOKEN = 'fixture-opaque-identity-token'
const CASHIER_URL = 'http://127.0.0.1:32123/cashier?ticket=one-use-secret'

describe('KT Identity KTPay topup', () => {
  let server: Server
  let origin: string
  let infoResponse: Record<string, unknown>
  let createResponse: Record<string, unknown>
  let statusResponse: unknown
  let responseStatuses: { info: number; pay: number; status: number }
  let requests: { method?: string; url?: string; authorization?: string; body?: unknown }[]
  let openBrowser: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>

  beforeEach(async () => {
    vi.stubEnv('ORCA_ACCOUNT_BACKEND', 'kt-identity')
    infoResponse = {
      enabled: true,
      methods: [
        { name: '支付宝', type: 'alipay' },
        { name: '微信支付', type: 'wechat_pay' },
        { name: '银联支付', type: 'union_pay' }
      ],
      min_topup: 10,
      max_topup: 100,
      amount_options: [10, 20, 100]
    }
    createResponse = {
      order_id: 'order-1',
      cashier_url: CASHIER_URL,
      amount: 10.8,
      requested: 10,
      status: 'pending'
    }
    statusResponse = {
      order_id: 'order-1',
      status: 'paid',
      paid_at: '2026-12-15T00:00:00.000Z',
      local_status: 'success',
      settled: false
    }
    responseStatuses = { info: 200, pay: 200, status: 200 }
    requests = []
    openBrowser = vi.fn<(url: string) => Promise<void>>(async () => {})
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) {
        chunks.push(Buffer.from(chunk))
      }
      const rawBody = Buffer.concat(chunks).toString()
      requests.push({
        method: req.method,
        url: req.url,
        authorization: req.headers.authorization,
        body: rawBody ? JSON.parse(rawBody) : undefined
      })
      const write = (status: number, value: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(value))
      }
      if (req.method === 'GET' && req.url === '/wallet/v1/ktpay/info') {
        write(responseStatuses.info, infoResponse)
        return
      }
      if (req.method === 'POST' && req.url === '/wallet/v1/ktpay/pay') {
        write(responseStatuses.pay, createResponse)
        return
      }
      if (req.method === 'GET' && req.url?.startsWith('/wallet/v1/ktpay/status/')) {
        write(responseStatuses.status, statusResponse)
        return
      }
      write(404, { error: 'unexpected_route' })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') {
      throw new Error('expected a local TCP address')
    }
    origin = `http://127.0.0.1:${address.port}`
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  function readAccess() {
    return Promise.resolve({ accessToken: TOKEN, newApiBaseUrl: origin })
  }

  function info() {
    return getCurrentKtIdentityTopupInfo('/unused', readAccess)
  }

  function create(args: unknown = { amount: 20, method: 'alipay' }) {
    return createCurrentKtIdentityTopup('/unused', args, openBrowser, readAccess)
  }

  function status(args: unknown = { orderId: 'order-1' }) {
    return getCurrentKtIdentityTopupStatus('/unused', args, readAccess)
  }

  it('reads and sanitizes payment capabilities with the opaque Identity token', async () => {
    await expect(info()).resolves.toEqual({
      status: 'ok',
      info: {
        enabled: true,
        methods: [
          { name: '支付宝', type: 'alipay' },
          { name: '微信支付', type: 'wechat_pay' }
        ],
        minTopup: 10,
        maxTopup: 100,
        amountOptions: [10, 20, 100]
      }
    })
    expect(requests).toEqual([
      {
        method: 'GET',
        url: '/wallet/v1/ktpay/info',
        authorization: `Bearer ${TOKEN}`,
        body: undefined
      }
    ])
  })

  it('creates an order without exposing the cashier URL or token to IPC', async () => {
    const result = await create({ amount: 11, method: 'alipay' })

    expect(result).toEqual({
      status: 'ok',
      order: { orderId: 'order-1', amount: 10.8, requested: 10, status: 'pending' }
    })
    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      'GET /wallet/v1/ktpay/info',
      'POST /wallet/v1/ktpay/pay'
    ])
    expect(requests[1]).toMatchObject({
      authorization: `Bearer ${TOKEN}`,
      body: { amount: 11, method: 'alipay' }
    })
    expect(openBrowser).toHaveBeenCalledExactlyOnceWith(CASHIER_URL)
    expect(JSON.stringify(result)).not.toContain(CASHIER_URL)
    expect(JSON.stringify(result)).not.toContain(TOKEN)
    expect(requests.some((request) => request.url === '/api/iam/token/ensure')).toBe(false)
  })

  it('rejects a non-integer requested principal', async () => {
    createResponse = { ...createResponse, requested: 10.5 }

    await expect(create()).resolves.toEqual({ status: 'invalid' })
    expect(openBrowser).not.toHaveBeenCalled()
  })

  it('requires local_status success even when settled is true', async () => {
    const paid = await status()
    expect(paid).toEqual({
      status: 'ok',
      order: {
        orderId: 'order-1',
        status: 'paid',
        paidAt: '2026-12-15T00:00:00.000Z',
        localStatus: 'success',
        settled: false
      }
    })
    expect(paid.status === 'ok' && isKtIdentityTopupSuccessful(paid.order)).toBe(true)

    statusResponse = {
      order_id: 'order-1',
      status: 'paid',
      paid_at: null,
      local_status: 'pending',
      settled: true
    }
    const unsettledLocally = await status()
    expect(unsettledLocally).toEqual({
      status: 'ok',
      order: {
        orderId: 'order-1',
        status: 'paid',
        paidAt: null,
        localStatus: 'pending',
        settled: true
      }
    })
    expect(
      unsettledLocally.status === 'ok' && isKtIdentityTopupSuccessful(unsettledLocally.order)
    ).toBe(false)
  })

  it.each([9, 101, 10.5, -1, '20', null])(
    'rejects invalid amount %s before creating an order',
    async (amount) => {
      await expect(create({ amount, method: 'alipay' })).resolves.toEqual({ status: 'invalid' })
      expect(requests.map((request) => request.url)).toEqual(['/wallet/v1/ktpay/info'])
      expect(openBrowser).not.toHaveBeenCalled()
    }
  )

  it.each(['wechat_pay', 'union_pay', 'ALIPAY'])(
    'rejects method %s unless the server offered that exact supported method',
    async (method) => {
      infoResponse = {
        ...infoResponse,
        methods: [{ name: '支付宝', type: 'alipay' }]
      }
      await expect(create({ amount: 20, method })).resolves.toEqual({ status: 'invalid' })
      expect(requests.map((request) => request.url)).toEqual(['/wallet/v1/ktpay/info'])
      expect(openBrowser).not.toHaveBeenCalled()
    }
  )

  it('fails closed when topups are disabled', async () => {
    infoResponse = { ...infoResponse, enabled: false }

    await expect(create()).resolves.toEqual({ status: 'unavailable' })
    expect(requests.map((request) => request.url)).toEqual(['/wallet/v1/ktpay/info'])
    expect(openBrowser).not.toHaveBeenCalled()
  })

  it.each([
    'http://public.example.test/cashier',
    'https://user:password@example.test/cashier',
    'ftp://example.test/cashier',
    'not-a-url'
  ])('rejects unsafe cashier URL %s', async (cashierUrl) => {
    createResponse = { ...createResponse, cashier_url: cashierUrl }

    const result = await create()
    expect(result).toEqual({ status: 'invalid' })
    expect(openBrowser).not.toHaveBeenCalled()
    expect(JSON.stringify(result)).not.toContain(cashierUrl)
    expect(JSON.stringify(result)).not.toContain(TOKEN)
  })

  it('allows only HTTPS in production and loopback HTTP in local tests', () => {
    expect(acceptedKtIdentityCashierUrl('https://pay.example.test/cashier', false)).toBe(
      'https://pay.example.test/cashier'
    )
    expect(acceptedKtIdentityCashierUrl(CASHIER_URL, false)).toBeNull()
    expect(acceptedKtIdentityCashierUrl(CASHIER_URL, true)).toBe(CASHIER_URL)
  })

  it.each([
    { httpStatus: 401, expected: 'reconnect-required' },
    { httpStatus: 403, expected: 'reconnect-required' },
    { httpStatus: 404, expected: 'unavailable' },
    { httpStatus: 400, expected: 'invalid' },
    { httpStatus: 429, expected: 'offline' },
    { httpStatus: 503, expected: 'offline' }
  ])(
    'maps HTTP $httpStatus to $expected without upstream details',
    async ({ httpStatus, expected }) => {
      responseStatuses.info = httpStatus
      infoResponse = { error: `sensitive-detail-${TOKEN}` }

      const result = await info()
      expect(result).toEqual({ status: expected })
      expect(JSON.stringify(result)).not.toContain(TOKEN)
    }
  )

  it('requires a current human session and valid responses', async () => {
    await expect(getCurrentKtIdentityTopupInfo('/unused', async () => null)).resolves.toEqual({
      status: 'reconnect-required'
    })

    infoResponse = { enabled: true, methods: [], min_topup: '10', max_topup: 100 }
    await expect(info()).resolves.toEqual({ status: 'invalid' })
  })

  it('encodes order IDs and rejects missing order IDs', async () => {
    await status({ orderId: 'order/1' })
    expect(requests[0].url).toBe('/wallet/v1/ktpay/status/order%2F1')

    await expect(status({ orderId: '' })).resolves.toEqual({ status: 'invalid' })
    expect(requests).toHaveLength(1)
  })
})
