import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { CloudDatabase } from '@orca-cloud/cloud-database/cloud-database'
import type {
  ArtifactListItem,
  ArtifactListPage,
  ArtifactWriteBody
} from '../../../../src/shared/artifacts/artifacts.js'
import type { Principal } from './identity.js'
import { HttpError } from './http-error.js'
import type { ObjectStore } from './object-store.js'
import { decryptUploadSecret, encryptUploadSecret } from './secret-codec.js'
import { numberField, optionalText, textField, type ArtifactRecord } from './schema.js'

const ARTIFACT_TTL_MS = 30 * 24 * 60 * 60 * 1000
const PAGE_SIZE = 50

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function mapArtifact(row: Record<string, unknown>): ArtifactRecord {
  const sourceContentType = textField(row.source_content_type)
  if (sourceContentType !== 'text/html' && sourceContentType !== 'text/markdown') {
    throw new Error('invalid_artifact_content_type')
  }
  return {
    slug: textField(row.slug),
    ownerId: textField(row.owner_id),
    workspaceId: textField(row.workspace_id),
    profileId: textField(row.profile_id),
    title: optionalText(row.title),
    originalFileName: optionalText(row.original_file_name),
    sourceContentType,
    objectKey: textField(row.object_key),
    byteSize: numberField(row.byte_size),
    createdAt: numberField(row.created_at),
    updatedAt: numberField(row.updated_at),
    expiresAt: numberField(row.expires_at),
    deletedAt: row.deleted_at === null ? null : numberField(row.deleted_at),
    editTokenHash: textField(row.edit_token_hash),
    editTokenCiphertext: textField(row.edit_token_ciphertext),
    idempotencyKey: textField(row.idempotency_key)
  }
}

function artifactItem(record: ArtifactRecord, publicOrigin: string): ArtifactListItem {
  return {
    artifact: {
      version: 1,
      slug: record.slug,
      title: record.title,
      originalFileName: record.originalFileName,
      sourceContentType: record.sourceContentType,
      renderedContentType: 'text/html',
      createdAt: new Date(record.createdAt).toISOString(),
      updatedAt: new Date(record.updatedAt).toISOString(),
      expiresAt: new Date(record.expiresAt).toISOString(),
      byteSize: record.byteSize,
      deletedAt: record.deletedAt ? new Date(record.deletedAt).toISOString() : null
    },
    shareUrl: `${publicOrigin}/a/${encodeURIComponent(record.slug)}`
  }
}

export class ArtifactService {
  constructor(
    private readonly database: CloudDatabase,
    private readonly objects: ObjectStore,
    private readonly publicOrigin: string,
    private readonly now: () => number = Date.now,
    private readonly secretKey: Buffer
  ) {}

  private async owned(principal: Principal, slug: string): Promise<ArtifactRecord | null> {
    const [row] = await this.database.query(
      'SELECT * FROM artifact_shares WHERE slug = ? AND owner_id = ? AND workspace_id = ?',
      [slug, principal.accountId, principal.workspaceId]
    )
    return row ? mapArtifact(row) : null
  }

  private assertEditor(record: ArtifactRecord, editToken: string | undefined): void {
    if (!editToken) throw new HttpError(403, 'edit_token_required')
    const expected = Buffer.from(record.editTokenHash, 'hex')
    const actual = Buffer.from(hash(editToken), 'hex')
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw new HttpError(403, 'edit_token_invalid')
    }
  }

  async create(
    principal: Principal,
    body: ArtifactWriteBody,
    idempotencyKey: string
  ): Promise<ArtifactListItem & { editToken: string }> {
    return this.database.transaction(async (database) => {
      await database.lockQuotaScope(
        `artifact:${principal.accountId}:${principal.workspaceId}:${idempotencyKey}`
      )
      const [existingRow] = await database.query(
        'SELECT * FROM artifact_shares WHERE owner_id = ? AND workspace_id = ? AND idempotency_key = ?',
        [principal.accountId, principal.workspaceId, idempotencyKey]
      )
      const content = Buffer.from(body.content, 'utf8')
      const objectKey = `orca/artifacts/${hash(content.toString('utf8'))}.txt`
      if (existingRow) {
        const artifact = mapArtifact(existingRow)
        if (
          artifact.objectKey !== objectKey ||
          artifact.sourceContentType !== body.contentType ||
          artifact.originalFileName !== body.fileName ||
          artifact.title !== (body.title ?? null)
        ) {
          throw new HttpError(409, 'idempotency_conflict')
        }
        return {
          ...artifactItem(artifact, this.publicOrigin),
          editToken: decryptUploadSecret(this.secretKey, artifact.editTokenCiphertext)
        }
      }
      const editToken = randomBytes(32).toString('base64url')
      await this.objects.put(objectKey, 'text/plain; charset=utf-8', content)
      const now = this.now()
      const artifact: ArtifactRecord = {
        slug: randomUUID(),
        ownerId: principal.accountId,
        workspaceId: principal.workspaceId,
        profileId: principal.profileId,
        title: body.title ?? null,
        originalFileName: body.fileName,
        sourceContentType: body.contentType,
        objectKey,
        byteSize: content.byteLength,
        createdAt: now,
        updatedAt: now,
        expiresAt: now + ARTIFACT_TTL_MS,
        deletedAt: null,
        editTokenHash: hash(editToken),
        editTokenCiphertext: encryptUploadSecret(this.secretKey, editToken),
        idempotencyKey
      }
      await database.query(
        `INSERT INTO artifact_shares (
          slug, owner_id, workspace_id, profile_id, title, original_file_name,
          source_content_type, object_key, byte_size, created_at, updated_at, expires_at,
          deleted_at, edit_token_hash, edit_token_ciphertext, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          artifact.slug,
          artifact.ownerId,
          artifact.workspaceId,
          artifact.profileId,
          artifact.title,
          artifact.originalFileName,
          artifact.sourceContentType,
          artifact.objectKey,
          artifact.byteSize,
          artifact.createdAt,
          artifact.updatedAt,
          artifact.expiresAt,
          artifact.deletedAt,
          artifact.editTokenHash,
          artifact.editTokenCiphertext,
          artifact.idempotencyKey
        ]
      )
      return { ...artifactItem(artifact, this.publicOrigin), editToken }
    })
  }

  async list(principal: Principal, cursor?: string): Promise<ArtifactListPage> {
    const rows = await this.database.query(
      `SELECT * FROM artifact_shares
       WHERE owner_id = ? AND workspace_id = ? AND deleted_at IS NULL AND expires_at > ?
         AND (? IS NULL OR slug > ?)
       ORDER BY slug ASC LIMIT ${PAGE_SIZE + 1}`,
      [principal.accountId, principal.workspaceId, this.now(), cursor ?? null, cursor ?? null]
    )
    const records = rows.map(mapArtifact)
    return {
      artifacts: records.slice(0, PAGE_SIZE).map((record) => artifactItem(record, this.publicOrigin)),
      ...(records.length > PAGE_SIZE ? { nextCursor: records[PAGE_SIZE - 1]?.slug } : {})
    }
  }

  async update(
    principal: Principal,
    slug: string,
    body: ArtifactWriteBody,
    editToken: string | undefined
  ): Promise<ArtifactListItem> {
    const artifact = await this.owned(principal, slug)
    if (!artifact || artifact.deletedAt || artifact.expiresAt <= this.now()) {
      throw new HttpError(404, 'artifact_not_found')
    }
    this.assertEditor(artifact, editToken)
    const content = Buffer.from(body.content, 'utf8')
    const objectKey = `orca/artifacts/${hash(content.toString('utf8'))}.txt`
    await this.objects.put(objectKey, 'text/plain; charset=utf-8', content)
    const updatedAt = this.now()
    await this.database.query(
      `UPDATE artifact_shares SET title = ?, original_file_name = ?, source_content_type = ?,
       object_key = ?, byte_size = ?, updated_at = ?, expires_at = ? WHERE slug = ?`,
      [
        body.title ?? null,
        body.fileName,
        body.contentType,
        objectKey,
        content.byteLength,
        updatedAt,
        updatedAt + ARTIFACT_TTL_MS,
        slug
      ]
    )
    return artifactItem(
      {
        ...artifact,
        title: body.title ?? null,
        originalFileName: body.fileName,
        sourceContentType: body.contentType,
        objectKey,
        byteSize: content.byteLength,
        updatedAt,
        expiresAt: updatedAt + ARTIFACT_TTL_MS
      },
      this.publicOrigin
    )
  }

  async remove(principal: Principal, slug: string, editToken?: string): Promise<void> {
    const artifact = await this.owned(principal, slug)
    if (!artifact) throw new HttpError(404, 'artifact_not_found')
    this.assertEditor(artifact, editToken)
    await this.database.query('UPDATE artifact_shares SET deleted_at = ? WHERE slug = ?', [
      this.now(),
      slug
    ])
  }

  async publicRead(slug: string): Promise<{ record: ArtifactRecord; body: Buffer }> {
    const [row] = await this.database.query(
      'SELECT * FROM artifact_shares WHERE slug = ? AND deleted_at IS NULL AND expires_at > ?',
      [slug, this.now()]
    )
    if (!row) throw new HttpError(404, 'artifact_not_found')
    const record = mapArtifact(row)
    const object = await this.objects.get(record.objectKey)
    return { record, body: object.body }
  }
}
