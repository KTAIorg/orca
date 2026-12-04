import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { decryptUploadSecret, encryptUploadSecret } from './secret-codec.js'

describe('upload secret encryption', () => {
  it('round-trips a token without storing it in plaintext and rejects tampering', () => {
    const key = randomBytes(32)
    const encrypted = encryptUploadSecret(key, 'test-upload-secret')
    expect(encrypted).not.toContain('test-upload-secret')
    expect(decryptUploadSecret(key, encrypted)).toBe('test-upload-secret')
    const parsed = JSON.parse(encrypted)
    parsed.value = Buffer.from('tampered').toString('base64')
    expect(() => decryptUploadSecret(key, JSON.stringify(parsed))).toThrow('upload_secret_invalid')
  })
})
