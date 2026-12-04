import { createServer, type Server } from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KtFileObjectStore } from './object-store.js'

describe('KtFileObjectStore', () => {
  let server: Server
  let store: KtFileObjectStore

  beforeEach(async () => {
    server = createServer(async (req, res) => {
      expect(req.headers['x-internal-token']).toBe('file-service-token')
      if (req.method === 'PUT' && req.url === '/internal/v1/objects/orca/artifacts/test.txt') {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(Buffer.from(chunk))
        expect(Buffer.concat(chunks).toString()).toBe('hello')
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ success: true, data: { object_key: 'orca/artifacts/test.txt' } }))
        return
      }
      if (req.method === 'GET' && req.url === '/internal/v1/objects/orca/artifacts/test.txt') {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('hello')
        return
      }
      if (req.method === 'POST' && req.url === '/internal/v1/objects/sign') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ success: true, data: { url: 'https://objects.test/signed', expires_in: 1 } }))
        return
      }
      res.writeHead(404).end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('expected TCP address')
    store = new KtFileObjectStore(`http://127.0.0.1:${address.port}`, 'file-service-token')
  })

  afterEach(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('uses only the service credential for reads, writes and readiness', async () => {
    await store.put('orca/artifacts/test.txt', 'text/plain', Buffer.from('hello'))
    expect((await store.get('orca/artifacts/test.txt')).body.toString()).toBe('hello')
    await store.ready()
    await expect(store.get('orca/artifacts/missing.txt')).rejects.toMatchObject({ status: 404 })
  })
})
