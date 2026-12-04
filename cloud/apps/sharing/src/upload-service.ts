import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { CloudDatabase } from '@orca-cloud/cloud-database/cloud-database'
import type { BotCloudVersion } from '../../../../src/main/bots/sharing/bot-share-contract.js'
import type { SkillCloudVersion } from '../../../../src/shared/skills/sharing/skill-cloud-contract.js'
import type { Principal } from './identity.js'
import { HttpError } from './http-error.js'
import type { ObjectStore } from './object-store.js'
import { decryptUploadSecret, encryptUploadSecret } from './secret-codec.js'
import { validateAndStorePackage, validatePackageManifest, clientVersion, type PackageKind } from './package-archive.js'
import { mapUpload, mapVersion } from './package-records.js'
import { readVersion } from './package-catalog.js'
import type { UploadRecord } from './schema.js'

const UPLOAD_TTL_MS = 10 * 60 * 1000

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export class UploadService {
  constructor(
    private readonly database: CloudDatabase,
    private readonly objects: ObjectStore,
    private readonly apiOrigin: string,
    private readonly now: () => number = Date.now,
    private readonly secretKey: Buffer
  ) {}

  private policy(upload: UploadRecord, secret: string): {
    id: string
    policy: { url: string; fields: Record<string, string>; expiresAt: string }
  } {
    return {
      id: upload.id,
      policy: {
        url: `${this.apiOrigin}/v1/upload-contents/${encodeURIComponent(upload.id)}`,
        fields: { upload_token: secret },
        expiresAt: new Date(upload.expiresAt).toISOString()
      }
    }
  }

  async create(
    principal: Principal,
    expectedArchiveSha256: string,
    expectedCompressedBytes: number,
    idempotencyKey: string
  ): Promise<ReturnType<UploadService['policy']>> {
    return this.database.transaction(async (database) => {
      await database.lockQuotaScope(`upload:${principal.accountId}:${idempotencyKey}`)
      const [existingRow] = await database.query(
      'SELECT * FROM upload_sessions WHERE owner_id = ? AND idempotency_key = ?',
      [principal.accountId, idempotencyKey]
    )
    const secret = existingRow ? decryptUploadSecret(this.secretKey, mapUpload(existingRow).secretCiphertext) : randomBytes(32).toString('base64url')
    if (existingRow) {
      const upload = mapUpload(existingRow)
      if (
        upload.expectedArchiveSha256 !== expectedArchiveSha256 ||
        upload.expectedCompressedBytes !== expectedCompressedBytes ||
        upload.workspaceId !== principal.workspaceId
      ) {
        throw new HttpError(409, 'idempotency_conflict')
      }
      const expiresAt = upload.status === 'finalized' ? upload.expiresAt : this.now() + UPLOAD_TTL_MS
      await database.query('UPDATE upload_sessions SET expires_at = ? WHERE id = ?', [
        expiresAt,
        upload.id
      ])
      return this.policy({ ...upload, expiresAt }, secret)
    }
    const upload: UploadRecord = {
      id: randomUUID(),
      ownerId: principal.accountId,
      workspaceId: principal.workspaceId,
      expectedArchiveSha256,
      expectedCompressedBytes,
      objectKey: `orca/packages/${expectedArchiveSha256}.tar.gz`,
      secretHash: hash(secret),
      secretCiphertext: encryptUploadSecret(this.secretKey, secret),
      status: 'pending',
      idempotencyKey,
      expiresAt: this.now() + UPLOAD_TTL_MS,
      createdAt: this.now()
    }
    await database.query(
      `INSERT INTO upload_sessions (
        id, owner_id, workspace_id, expected_archive_sha256, expected_compressed_bytes,
        object_key, secret_hash, secret_ciphertext, status, idempotency_key, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        upload.id,
        upload.ownerId,
        upload.workspaceId,
        upload.expectedArchiveSha256,
        upload.expectedCompressedBytes,
        upload.objectKey,
        upload.secretHash,
        upload.secretCiphertext,
        upload.status,
        upload.idempotencyKey,
        upload.expiresAt,
        upload.createdAt
      ]
    )
      return this.policy(upload, secret)
    })
  }

  private async owned(principal: Principal, uploadId: string): Promise<UploadRecord> {
    const [row] = await this.database.query(
      'SELECT * FROM upload_sessions WHERE id = ? AND owner_id = ? AND workspace_id = ?',
      [uploadId, principal.accountId, principal.workspaceId]
    )
    if (!row) throw new HttpError(404, 'upload_not_found')
    return mapUpload(row)
  }

  async receive(principal: Principal, uploadId: string, secret: string, archive: Buffer): Promise<void> {
    const upload = await this.owned(principal, uploadId)
    const expected = Buffer.from(upload.secretHash, 'hex')
    const actual = Buffer.from(hash(secret), 'hex')
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw new HttpError(403, 'upload_token_invalid')
    }
    if (upload.status !== 'finalized' && upload.expiresAt <= this.now()) {
      throw new HttpError(410, 'upload_expired')
    }
    const validated = await validateAndStorePackage(
      this.objects,
      archive,
      upload.expectedArchiveSha256,
      upload.expectedCompressedBytes
    )
    await this.database.query(
      `UPDATE upload_sessions SET status = 'received', kind = ?, manifest_json = ?, package_id = ?
       WHERE id = ?`,
      [validated.kind, JSON.stringify(validated.manifest), validated.packageId, upload.id]
    )
  }

  async finalize(
    principal: Principal,
    uploadId: string,
    releaseNotes: string,
    publisherDisplayName?: string
  ): Promise<SkillCloudVersion | BotCloudVersion> {
    const upload = await this.owned(principal, uploadId)
    if (upload.status === 'pending') throw new HttpError(409, 'upload_not_received')
    if (!upload.kind || !upload.manifest || !upload.packageId) {
      throw new HttpError(409, 'upload_not_received')
    }
    const validated = validatePackageManifest(upload.kind, upload.manifest)
    const kind: PackageKind = upload.kind
    return this.database.transaction(async (database) => {
      await database.lockQuotaScope(`package:${principal.accountId}:${principal.workspaceId}:${upload.packageId}`)
      const [sameName] = await database.query(
        'SELECT id FROM package_records WHERE owner_id = ? AND workspace_id = ? AND kind = ? AND name = ? AND deleted_at IS NULL',
        [principal.accountId, principal.workspaceId, kind, validated.name]
      )
      if (sameName && sameName.id !== upload.packageId) {
        throw new HttpError(409, 'package_name_conflict')
      }
      const [existingPackage] = await database.query(
        'SELECT * FROM package_records WHERE id = ? AND owner_id = ? AND workspace_id = ? AND kind = ?',
        [upload.packageId, principal.accountId, principal.workspaceId, kind]
      )
      if (existingPackage && existingPackage.deleted_at) {
        throw new HttpError(409, 'package_deleted')
      }
      if (existingPackage && existingPackage.name !== validated.name) {
        throw new HttpError(409, 'package_name_mismatch')
      }
      if (!existingPackage) {
        await database.query(
          `INSERT INTO package_records (id, owner_id, workspace_id, kind, name, description, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            upload.packageId,
            principal.accountId,
            principal.workspaceId,
            kind,
            validated.name,
            validated.description,
            this.now()
          ]
        )
      }
      const [existingVersion] = await database.query(
        'SELECT * FROM package_versions WHERE package_id = ? AND archive_sha256 = ?',
        [upload.packageId, upload.expectedArchiveSha256]
      )
      if (existingVersion) {
        await database.query("UPDATE upload_sessions SET status = 'finalized' WHERE id = ?", [upload.id])
        return clientVersion(mapVersion(existingVersion), kind)
      }
      if (upload.status === 'finalized') {
        const existing = await readVersion(database, validated.versionId, kind)
        return clientVersion(existing, kind)
      }
      const createdAt = Date.parse(validated.createdAt)
      await database.query(
        `INSERT INTO package_versions (
          id, package_id, manifest_json, package_digest, archive_sha256, compressed_bytes,
          object_key, created_at, release_notes, publisher_display_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          validated.versionId,
          upload.packageId,
          JSON.stringify(validated.manifest),
          validated.packageDigest,
          upload.expectedArchiveSha256,
          upload.expectedCompressedBytes,
          upload.objectKey,
          Number.isFinite(createdAt) ? createdAt : this.now(),
          releaseNotes,
          publisherDisplayName ?? null
        ]
      )
      await database.query("UPDATE upload_sessions SET status = 'finalized' WHERE id = ?", [upload.id])
      const [version] = await database.query('SELECT * FROM package_versions WHERE id = ?', [
        validated.versionId
      ])
      if (!version) throw new HttpError(500, 'version_commit_failed')
      return clientVersion(mapVersion(version), kind)
    })
  }
}
