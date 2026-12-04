import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { HttpError } from './http-error.js'

export function encryptUploadSecret(key: Buffer, value: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return JSON.stringify({
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    value: encrypted.toString('base64')
  })
}

export function decryptUploadSecret(key: Buffer, encoded: string): string {
  try {
    const parsed = z.object({ iv: z.string(), tag: z.string(), value: z.string() }).parse(JSON.parse(encoded))
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'))
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(parsed.value, 'base64')), decipher.final()]).toString(
      'utf8'
    )
  } catch {
    throw new HttpError(500, 'upload_secret_invalid')
  }
}
