import { randomBytes } from 'node:crypto'

export type SharingConfig = {
  identityBaseUrl: string
  apiOrigin: string
  publicOrigin: string
  databaseUrl?: string
  dataDir: string
  storage: 'memory' | 'kt-file-api'
  fileApiUrl: string
  fileInternalToken?: string
  version: string
  host: string
  port: number
  metricsPort?: number
  metricsToken?: string
  uploadEncryptionKey: Buffer
  relayEnabled: boolean
  trustedProxyHops: number
}

function origin(
  value: string | undefined,
  fallback: string | undefined,
  production: boolean,
  allowClusterHttp = false
): string {
  if (!value && production && !fallback) throw new Error('missing_public_origin')
  const parsed = new URL(value ?? fallback ?? 'http://127.0.0.1:8790')
  if (production && parsed.protocol !== 'https:') throw new Error('public_origin_requires_https')
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && (loopback || allowClusterHttp))) {
    throw new Error('origin_requires_https')
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
    throw new Error('origin_must_not_contain_credentials_or_paths')
  }
  return parsed.origin
}

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
    throw new Error('invalid_listener_port')
  }
  return parsed
}

function nonnegativeInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isInteger(parsed) || parsed < 0) throw new Error('invalid_trusted_proxy_hops')
  return parsed
}

function uploadKey(env: NodeJS.ProcessEnv, production: boolean): Buffer {
  const raw = env.ORCA_SHARE_UPLOAD_ENCRYPTION_KEY?.trim()
  if (!raw) {
    if (production) throw new Error('production_requires_upload_encryption_key')
    return randomBytes(32)
  }
  const key = /^[a-f0-9]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64')
  if (key.byteLength !== 32) throw new Error('invalid_upload_encryption_key')
  return key
}

export function readSharingConfig(env: NodeJS.ProcessEnv = process.env): SharingConfig {
  const production = env.NODE_ENV === 'production'
  const storage = env.ORCA_SHARE_STORAGE ?? (production ? 'kt-file-api' : 'memory')
  if (storage !== 'memory' && storage !== 'kt-file-api') throw new Error('invalid_storage_driver')
  if (production && storage !== 'kt-file-api') throw new Error('production_requires_file_api')
  const databaseUrl = env.ORCA_SHARE_DATABASE_URL?.trim() || undefined
  if (production && !databaseUrl) throw new Error('production_requires_postgres')
  const fileInternalToken = env.ORCA_SHARE_FILE_INTERNAL_TOKEN?.trim() || undefined
  if (storage === 'kt-file-api' && !fileInternalToken) throw new Error('missing_file_api_credential')
  const version = env.ORCA_SHARE_VERSION?.trim() || 'dev'
  if (production && version === 'dev') throw new Error('production_requires_immutable_version')
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(version)) throw new Error('invalid_version')
  const metricsToken = env.ORCA_SHARE_METRICS_TOKEN?.trim() || undefined
  if (production && !metricsToken) throw new Error('production_requires_metrics_credential')
  const apiOrigin = origin(env.ORCA_SHARE_API_ORIGIN, undefined, production)
  const publicOrigin = origin(env.ORCA_SHARE_PUBLIC_ORIGIN, undefined, production)
  if (apiOrigin === publicOrigin) throw new Error('sharing_requires_distinct_origins')
  return {
    identityBaseUrl: origin(env.KT_IDENTITY_BASE_URL, 'https://login.ktyun.cc', production),
    apiOrigin,
    publicOrigin,
    ...(databaseUrl ? { databaseUrl } : {}),
    dataDir: env.ORCA_SHARE_DATA_DIR?.trim() || '.orca-sharing',
    storage,
    fileApiUrl: origin(
      env.ORCA_SHARE_FILE_API_URL,
      'http://kt-file-api.kt-api-prod.svc.cluster.local:8080',
      false,
      true
    ),
    ...(fileInternalToken ? { fileInternalToken } : {}),
    version,
    host: env.ORCA_SHARE_HOST?.trim() || (production ? '0.0.0.0' : '127.0.0.1'),
    port: positiveInteger(env.ORCA_SHARE_PORT, 8790),
    ...(env.ORCA_SHARE_METRICS_PORT
      ? { metricsPort: positiveInteger(env.ORCA_SHARE_METRICS_PORT, 9091) }
      : {}),
    ...(metricsToken ? { metricsToken } : {}),
    uploadEncryptionKey: uploadKey(env, production),
    relayEnabled: env.ORCA_SHARE_RELAY_ENABLED === '1',
    trustedProxyHops: nonnegativeInteger(env.ORCA_SHARE_TRUSTED_PROXY_HOPS, production ? 1 : 0)
  }
}
