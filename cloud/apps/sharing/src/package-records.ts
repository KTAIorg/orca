// Package rows are decoded once at the persistence boundary.
import {
  numberField,
  optionalText,
  textField,
  type PackageRecord,
  type UploadRecord,
  type VersionRecord
} from './schema.js'

export function mapPackage(row: Record<string, unknown>): PackageRecord {
  const kind = textField(row.kind)
  if (kind !== 'skill' && kind !== 'bot') throw new Error('invalid_package_kind')
  return {
    id: textField(row.id),
    ownerId: textField(row.owner_id),
    workspaceId: textField(row.workspace_id),
    kind,
    name: textField(row.name),
    description: textField(row.description),
    createdAt: numberField(row.created_at),
    deletedAt: row.deleted_at === null ? null : numberField(row.deleted_at)
  }
}

export function mapVersion(row: Record<string, unknown>): VersionRecord {
  return {
    id: textField(row.id),
    packageId: textField(row.package_id),
    manifest: JSON.parse(textField(row.manifest_json)),
    packageDigest: textField(row.package_digest),
    archiveSha256: textField(row.archive_sha256),
    compressedBytes: numberField(row.compressed_bytes),
    objectKey: textField(row.object_key),
    createdAt: numberField(row.created_at),
    releaseNotes: textField(row.release_notes),
    publisherDisplayName: optionalText(row.publisher_display_name)
  }
}

export function mapUpload(row: Record<string, unknown>): UploadRecord {
  const status = textField(row.status)
  if (status !== 'pending' && status !== 'received' && status !== 'finalized') {
    throw new Error('invalid_upload_status')
  }
  const kind = optionalText(row.kind)
  if (kind !== null && kind !== 'skill' && kind !== 'bot') throw new Error('invalid_package_kind')
  return {
    id: textField(row.id),
    ownerId: textField(row.owner_id),
    workspaceId: textField(row.workspace_id),
    expectedArchiveSha256: textField(row.expected_archive_sha256),
    expectedCompressedBytes: numberField(row.expected_compressed_bytes),
    ...(kind ? { kind } : {}),
    ...(row.manifest_json ? { manifest: JSON.parse(textField(row.manifest_json)) } : {}),
    ...(row.package_id ? { packageId: textField(row.package_id) } : {}),
    objectKey: textField(row.object_key),
    secretHash: textField(row.secret_hash),
    secretCiphertext: textField(row.secret_ciphertext),
    status,
    idempotencyKey: textField(row.idempotency_key),
    expiresAt: numberField(row.expires_at),
    createdAt: numberField(row.created_at)
  }
}
