const SCHEMA = `
CREATE TABLE IF NOT EXISTS {schema}artifact_shares (
  slug TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL DEFAULT '',
  profile_id TEXT NOT NULL,
  title TEXT,
  original_file_name TEXT,
  source_content_type TEXT NOT NULL,
  object_key TEXT NOT NULL,
  byte_size BIGINT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  deleted_at BIGINT,
  edit_token_hash TEXT NOT NULL,
  edit_token_ciphertext TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  UNIQUE (owner_id, workspace_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS sharing_artifact_owner ON {schema}artifact_shares(owner_id, workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sharing_artifact_expiry ON {schema}artifact_shares(expires_at);

CREATE TABLE IF NOT EXISTS {schema}package_records (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  deleted_at BIGINT,
  UNIQUE (owner_id, workspace_id, kind, name)
);
CREATE INDEX IF NOT EXISTS sharing_package_owner ON {schema}package_records(owner_id, workspace_id, kind, name);

CREATE TABLE IF NOT EXISTS {schema}package_versions (
  id TEXT PRIMARY KEY,
  package_id TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  package_digest TEXT NOT NULL,
  archive_sha256 TEXT NOT NULL,
  compressed_bytes BIGINT NOT NULL,
  object_key TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  release_notes TEXT NOT NULL DEFAULT '',
  publisher_display_name TEXT,
  UNIQUE (package_id, archive_sha256)
);
CREATE INDEX IF NOT EXISTS sharing_version_package ON {schema}package_versions(package_id, created_at DESC);

CREATE TABLE IF NOT EXISTS {schema}shares (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL DEFAULT '',
  package_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  url TEXT NOT NULL,
  pinned_version_id TEXT NOT NULL,
  idempotency_key TEXT,
  canonical INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  expires_at BIGINT,
  revoked_at BIGINT
);
CREATE INDEX IF NOT EXISTS sharing_share_package ON {schema}shares(package_id, kind, revoked_at);
CREATE UNIQUE INDEX IF NOT EXISTS sharing_share_idempotency ON {schema}shares(owner_id, idempotency_key);

CREATE TABLE IF NOT EXISTS {schema}upload_sessions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL DEFAULT '',
  expected_archive_sha256 TEXT NOT NULL,
  expected_compressed_bytes BIGINT NOT NULL,
  kind TEXT,
  manifest_json TEXT,
  package_id TEXT,
  object_key TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  secret_ciphertext TEXT NOT NULL,
  status TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL,
  UNIQUE (owner_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS sharing_upload_expiry ON {schema}upload_sessions(expires_at);

CREATE TABLE IF NOT EXISTS {schema}download_grants (
  id TEXT PRIMARY KEY,
  share_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  object_key TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS sharing_download_expiry ON {schema}download_grants(expires_at);
`

export function sharingSchemaStatements(postgres: boolean): string[] {
  return SCHEMA.replaceAll('{schema}', postgres ? 'orca_share.' : '')
    .replace(/--[^\n]*/g, '')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean)
}

export type ArtifactRecord = {
  slug: string
  ownerId: string
  workspaceId: string
  profileId: string
  title: string | null
  originalFileName: string | null
  sourceContentType: 'text/html' | 'text/markdown'
  objectKey: string
  byteSize: number
  createdAt: number
  updatedAt: number
  expiresAt: number
  deletedAt: number | null
  editTokenHash: string
  editTokenCiphertext: string
  idempotencyKey: string
}

export type PackageRecord = {
  id: string
  ownerId: string
  workspaceId: string
  kind: 'skill' | 'bot'
  name: string
  description: string
  createdAt: number
  deletedAt: number | null
}

export type VersionRecord = {
  id: string
  packageId: string
  manifest: unknown
  packageDigest: string
  archiveSha256: string
  compressedBytes: number
  objectKey: string
  createdAt: number
  releaseNotes: string
  publisherDisplayName: string | null
}

export type ShareRecord = {
  id: string
  ownerId: string
  workspaceId: string
  packageId: string
  kind: 'skill' | 'bot'
  url: string
  pinnedVersionId: string
  idempotencyKey: string | null
  canonical: boolean
  createdAt: number
  expiresAt: number | null
  revokedAt: number | null
}

export type UploadRecord = {
  id: string
  ownerId: string
  workspaceId: string
  expectedArchiveSha256: string
  expectedCompressedBytes: number
  kind?: 'skill' | 'bot'
  manifest?: unknown
  packageId?: string
  objectKey: string
  secretHash: string
  secretCiphertext: string
  status: 'pending' | 'received' | 'finalized'
  idempotencyKey: string
  expiresAt: number
  createdAt: number
}

export function numberField(value: unknown): number {
  const result = Number(value)
  if (!Number.isFinite(result)) throw new Error('invalid_database_number')
  return result
}

export function textField(value: unknown): string {
  if (typeof value !== 'string') throw new Error('invalid_database_text')
  return value
}

export function optionalText(value: unknown): string | null {
  return value === null || value === undefined ? null : textField(value)
}
