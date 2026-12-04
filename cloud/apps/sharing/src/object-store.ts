import type { ContentfulStatusCode } from 'hono/utils/http-status'

export type StoredObject = { body: Buffer; contentType: string }

export class ObjectStoreError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string
  ) {
    super(code)
    this.name = 'ObjectStoreError'
  }
}

export type ObjectStore = {
  put(key: string, contentType: string, body: Buffer): Promise<void>
  get(key: string): Promise<StoredObject>
  ready(): Promise<void>
}

function assertKey(key: string): void {
  if (!/^orca\/[a-z0-9][a-z0-9/_-]*(?:\.[a-z0-9]+)*$/i.test(key) || key.includes('..')) {
    throw new Error('invalid_object_key')
  }
}

export class MemoryObjectStore implements ObjectStore {
  private readonly objects = new Map<string, StoredObject>()

  async put(key: string, contentType: string, body: Buffer): Promise<void> {
    assertKey(key)
    this.objects.set(key, { body: Buffer.from(body), contentType })
  }

  async get(key: string): Promise<StoredObject> {
    assertKey(key)
    const object = this.objects.get(key)
    if (!object) throw new ObjectStoreError(404, 'object_not_found')
    return { body: Buffer.from(object.body), contentType: object.contentType }
  }

  async ready(): Promise<void> {}
}

export class KtFileObjectStore implements ObjectStore {
  constructor(
    private readonly baseUrl: string,
    private readonly internalToken: string,
    private readonly fetcher: typeof fetch = fetch
  ) {}

  private async request(
    path: string,
    init: { method: 'GET' | 'PUT' | 'POST'; body?: ArrayBufferView<ArrayBuffer> | string; contentType?: string }
  ): Promise<Response> {
    const response = await this.fetcher(new URL(path, `${this.baseUrl}/`), {
      method: init.method,
      headers: {
        'x-internal-token': this.internalToken,
        ...(init.contentType ? { 'content-type': init.contentType } : {})
      },
      ...(init.body === undefined ? {} : { body: init.body }),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000)
    })
    if (!response.ok) {
      throw new ObjectStoreError(
        response.status === 404 ? 404 : response.status === 413 ? 413 : 503,
        response.status === 404 ? 'object_not_found' : 'object_storage_unavailable'
      )
    }
    return response
  }

  async put(key: string, contentType: string, body: Buffer): Promise<void> {
    assertKey(key)
    await this.request(`/internal/v1/objects/${key}`, {
      method: 'PUT',
      body: new Uint8Array(body),
      contentType
    })
  }

  async get(key: string): Promise<StoredObject> {
    assertKey(key)
    const response = await this.request(`/internal/v1/objects/${key}`, { method: 'GET' })
    return {
      body: Buffer.from(await response.arrayBuffer()),
      contentType: response.headers.get('content-type') ?? 'application/octet-stream'
    }
  }

  async ready(): Promise<void> {
    await this.request('/internal/v1/objects/sign', {
      method: 'POST',
      body: JSON.stringify({ object_key: 'orca/readiness', method: 'GET', ttl_seconds: 1 }),
      contentType: 'application/json'
    })
  }
}
