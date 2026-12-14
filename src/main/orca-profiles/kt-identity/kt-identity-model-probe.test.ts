import { createServer, type Server } from 'node:http'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { testCurrentKtIdentityModel } from './kt-identity-model-probe'

const TOKEN = 'fixture-human-token'
const MODEL = 'kimi-k2.5'

describe('KT Identity model probe', () => {
  let server: Server
  let origin: string
  let modelsMode:
    | 'ok'
    | 'empty'
    | 'malformed'
    | 'unauthorized'
    | 'offline'
    | 'unsupported'
    | 'unavailable'
  let completionMode: 'ok' | 'invalid'
  let ensureMode: 'ok' | 'unauthorized' | 'invalid'
  let managedRelayKey: string
  let catalogIds: string[] | undefined
  let requests: {
    method?: string
    url?: string
    authorization?: string
    tokenName?: string
    body?: unknown
  }[]

  beforeEach(async () => {
    modelsMode = 'ok'
    completionMode = 'ok'
    ensureMode = 'ok'
    managedRelayKey = randomUUID()
    catalogIds = undefined
    requests = []
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) {
        chunks.push(Buffer.from(chunk))
      }
      const rawBody = Buffer.concat(chunks).toString()
      const body = rawBody ? JSON.parse(rawBody) : undefined
      const tokenName = req.headers['x-kito-token-name']
      requests.push({
        method: req.method,
        url: req.url,
        authorization: req.headers.authorization,
        tokenName: typeof tokenName === 'string' ? tokenName : undefined,
        body
      })
      if (req.method === 'POST' && req.url === '/api/iam/token/ensure') {
        const status = ensureMode === 'unauthorized' ? 401 : 200
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify(
            ensureMode === 'invalid' ? { data: {} } : { data: { key: managedRelayKey } }
          )
        )
        return
      }
      if (req.method === 'GET' && req.url === '/v1/models') {
        const status =
          modelsMode === 'unsupported' && req.headers.authorization !== `Bearer ${managedRelayKey}`
            ? 404
            : modelsMode === 'unavailable' &&
                req.headers.authorization !== `Bearer ${managedRelayKey}`
              ? 503
              : modelsMode === 'unauthorized'
                ? 401
                : modelsMode === 'offline'
                  ? 503
                  : 200
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data:
              modelsMode === 'malformed'
                ? 'not-an-array'
                : (
                    catalogIds ?? [
                      'service:orca-prod',
                      ...(modelsMode === 'empty' ? [] : [MODEL, 'unrelated-model'])
                    ]
                  ).map((id) => ({ id }))
          })
        )
        return
      }
      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify(
            completionMode === 'invalid'
              ? {
                  error: { message: 'sensitive-upstream-detail', headers: { authorization: TOKEN } }
                }
              : { choices: [{ message: { content: 'KT model connection OK' } }] }
          )
        )
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end('{}')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') {
      throw new Error('expected a local TCP address')
    }
    origin = `http://127.0.0.1:${address.port}`
  })

  afterEach(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  function probe(baseUrl = origin) {
    return testCurrentKtIdentityModel('/unused', async () => ({
      accessToken: TOKEN,
      newApiBaseUrl: baseUrl
    }))
  }

  it('selects only the allowed model and returns sanitized success', async () => {
    const result = await probe()

    expect(result).toEqual({ status: 'success', model: MODEL, content: 'KT model connection OK' })
    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      'GET /v1/models',
      'POST /v1/chat/completions'
    ])
    for (const request of requests) {
      expect(request).toMatchObject({ authorization: `Bearer ${TOKEN}`, tokenName: 'orca' })
    }
    expect(requests[1].body).toMatchObject({ model: MODEL, stream: false, max_tokens: 32 })
    expect(JSON.stringify(requests[1].body)).not.toContain('service:orca-prod')
    expect(JSON.stringify(result)).not.toContain(TOKEN)
  })

  it.each([
    {
      catalog: ['zeta-model', 'gpt-4o-mini', 'gemini-2.5-flash'],
      expected: 'gpt-4o-mini'
    },
    {
      catalog: ['zeta-model', 'gemini-2.5-flash', 'alpha-model'],
      expected: 'gemini-2.5-flash'
    },
    {
      catalog: ['zeta-model', 'alpha-model', 'service:orca-prod'],
      expected: 'alpha-model'
    }
  ])('selects $expected deterministically from the catalog', async ({ catalog, expected }) => {
    catalogIds = catalog

    const result = await probe()

    expect(result).toEqual({
      status: 'success',
      model: expected,
      content: 'KT model connection OK'
    })
    expect(requests[1].body).toMatchObject({ model: expected })
    expect(JSON.stringify(requests[1].body)).not.toContain('service:orca-prod')
  })

  it('does not call completions when no allowed model exists', async () => {
    modelsMode = 'empty'

    await expect(probe()).resolves.toEqual({ status: 'error', reason: 'no-model' })
    expect(requests).toHaveLength(1)
  })

  it('does not call completions for a malformed catalog', async () => {
    modelsMode = 'malformed'

    await expect(probe()).resolves.toEqual({ status: 'error', reason: 'no-model' })
    expect(requests).toHaveLength(1)
  })

  it('never falls back to service:orca-prod', async () => {
    catalogIds = ['service:orca-prod']

    await expect(probe()).resolves.toEqual({ status: 'error', reason: 'no-model' })
    expect(requests).toHaveLength(1)
  })

  it('fails closed on an unauthorized service session', async () => {
    modelsMode = 'unauthorized'
    ensureMode = 'unauthorized'

    await expect(probe()).resolves.toEqual({ status: 'error', reason: 'invalid-session' })
    expect(requests).toHaveLength(2)
  })

  it('fails closed without a current human session or on public HTTP', async () => {
    await expect(testCurrentKtIdentityModel('/unused', async () => null)).resolves.toEqual({
      status: 'error',
      reason: 'invalid-session'
    })
    await expect(probe('http://public.example.test')).resolves.toEqual({
      status: 'error',
      reason: 'invalid-session'
    })
    expect(requests).toEqual([])
  })

  it('sanitizes malformed completion responses', async () => {
    completionMode = 'invalid'

    const result = await probe()

    expect(result).toEqual({ status: 'error', reason: 'invalid', model: MODEL })
    expect(JSON.stringify(result)).not.toContain('sensitive-upstream-detail')
    expect(JSON.stringify(result)).not.toContain(TOKEN)
  })

  it('falls back to a managed orca relay key for models and completion', async () => {
    modelsMode = 'unsupported'

    const result = await probe()

    expect(result).toEqual({ status: 'success', model: MODEL, content: 'KT model connection OK' })
    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      'GET /v1/models',
      'POST /api/iam/token/ensure',
      'GET /v1/models',
      'POST /v1/chat/completions'
    ])
    expect(requests[0].authorization).toBe(`Bearer ${TOKEN}`)
    expect(requests[1]).toMatchObject({ authorization: `Bearer ${TOKEN}`, body: { name: 'orca' } })
    expect(requests[2].authorization).toBe(`Bearer ${managedRelayKey}`)
    expect(requests[3].authorization).toBe(`Bearer ${managedRelayKey}`)
    expect(requests[3].body).toMatchObject({ model: MODEL, stream: false })
    expect(JSON.stringify(requests[3].body)).not.toContain('service:orca-prod')
    expect(JSON.stringify(result)).not.toContain(managedRelayKey)
    expect(JSON.stringify(result)).not.toContain(TOKEN)
  })

  it('falls back to a managed relay key after a direct 503', async () => {
    modelsMode = 'unavailable'

    const result = await probe()

    expect(result).toEqual({ status: 'success', model: MODEL, content: 'KT model connection OK' })
    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      'GET /v1/models',
      'POST /api/iam/token/ensure',
      'GET /v1/models',
      'POST /v1/chat/completions'
    ])
    expect(requests[0].authorization).toBe(`Bearer ${TOKEN}`)
    expect(requests[1]).toMatchObject({ authorization: `Bearer ${TOKEN}`, body: { name: 'orca' } })
    expect(requests[2].authorization).toBe(`Bearer ${managedRelayKey}`)
    expect(requests[3].authorization).toBe(`Bearer ${managedRelayKey}`)
    expect(JSON.stringify(result)).not.toContain(managedRelayKey)
    expect(JSON.stringify(result)).not.toContain(TOKEN)
  })

  it('uses a sanitized error when ensure returns no managed key', async () => {
    modelsMode = 'unsupported'
    ensureMode = 'invalid'

    const result = await probe()

    expect(result).toEqual({ status: 'error', reason: 'invalid' })
    expect(requests).toHaveLength(2)
    expect(JSON.stringify(result)).not.toContain(managedRelayKey)
  })

  it('maps service outages without returning upstream details', async () => {
    modelsMode = 'offline'

    await expect(probe()).resolves.toEqual({ status: 'error', reason: 'offline' })
  })
})
