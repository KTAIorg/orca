import { describe, expect, it } from 'vitest'
import { readSharingConfig } from './config.js'

const production: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  ORCA_SHARE_DATABASE_URL: 'postgres://app:password@db/orca',
  ORCA_SHARE_FILE_INTERNAL_TOKEN: 'file-token',
  ORCA_SHARE_UPLOAD_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  ORCA_SHARE_METRICS_TOKEN: 'metrics-token',
  ORCA_SHARE_API_ORIGIN: 'https://orca-cloud.ktyun.cc',
  ORCA_SHARE_PUBLIC_ORIGIN: 'https://orca-share.ktyun.cc',
  ORCA_SHARE_VERSION: 'sha-abc123'
}

describe('production configuration', () => {
  it('requires managed storage and an immutable version', () => {
    const config = readSharingConfig(production)
    expect(config).toMatchObject({
      storage: 'kt-file-api',
      version: 'sha-abc123',
      host: '0.0.0.0',
      identityBaseUrl: 'https://login.ktyun.cc'
    })
  })

  it('fails closed for missing dependencies and untrusted boundaries', () => {
    expect(() => readSharingConfig({ ...production, ORCA_SHARE_DATABASE_URL: undefined })).toThrow(
      'production_requires_postgres'
    )
    expect(() => readSharingConfig({ ...production, ORCA_SHARE_UPLOAD_ENCRYPTION_KEY: undefined })).toThrow(
      'production_requires_upload_encryption_key'
    )
    expect(() =>
      readSharingConfig({ ...production, ORCA_SHARE_API_ORIGIN: production.ORCA_SHARE_PUBLIC_ORIGIN })
    ).toThrow('sharing_requires_distinct_origins')
    expect(() => readSharingConfig({ ...production, ORCA_SHARE_VERSION: 'bad\nversion' })).toThrow(
      'invalid_version'
    )
    expect(() => readSharingConfig({ ...production, ORCA_SHARE_FILE_API_URL: 'ftp://invalid' })).toThrow(
      'origin_requires_https'
    )
  })
})
