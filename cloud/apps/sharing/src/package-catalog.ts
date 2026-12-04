import type { CloudDatabase } from '@orca-cloud/cloud-database/cloud-database'
import type { BotCloudVersion } from '../../../../src/main/bots/sharing/bot-share-contract.js'
import type { SkillCloudPackageDetails, SkillCloudVersion } from '../../../../src/shared/skills/sharing/skill-cloud-contract.js'
import type { Principal } from './identity.js'
import { HttpError } from './http-error.js'
import { clientVersion, type PackageKind } from './package-archive.js'
import { mapPackage, mapVersion } from './package-records.js'
import type { PackageRecord, ShareRecord, VersionRecord } from './schema.js'
import { numberField, optionalText, textField } from './schema.js'

export function mapShare(row: Record<string, unknown>): ShareRecord {
  const kind = textField(row.kind)
  if (kind !== 'skill' && kind !== 'bot') throw new Error('invalid_share_kind')
  return {
    id: textField(row.id),
    ownerId: textField(row.owner_id),
    workspaceId: textField(row.workspace_id),
    packageId: textField(row.package_id),
    kind,
    url: textField(row.url),
    pinnedVersionId: textField(row.pinned_version_id),
    idempotencyKey: optionalText(row.idempotency_key),
    canonical: row.canonical === 1 || row.canonical === true,
    createdAt: numberField(row.created_at),
    expiresAt: row.expires_at === null ? null : numberField(row.expires_at),
    revokedAt: row.revoked_at === null ? null : numberField(row.revoked_at)
  }
}

export async function readVersion(
  database: CloudDatabase,
  versionId: string,
  kind: PackageKind
): Promise<VersionRecord> {
  const [row] = await database.query(
    `SELECT v.* FROM package_versions v
     JOIN package_records p ON p.id = v.package_id
     WHERE v.id = ? AND p.kind = ? AND p.deleted_at IS NULL`,
    [versionId, kind]
  )
  if (!row) throw new HttpError(404, 'version_not_found')
  return mapVersion(row)
}

export type PackageDetails = Omit<SkillCloudPackageDetails, 'versions'> & {
  versions: (SkillCloudVersion | BotCloudVersion)[]
}

export class PackageCatalog {
  constructor(private readonly database: CloudDatabase) {}

  async owned(principal: Principal, packageId: string, kind: PackageKind): Promise<PackageRecord> {
    const [row] = await this.database.query(
      `SELECT * FROM package_records
       WHERE id = ? AND owner_id = ? AND workspace_id = ? AND kind = ? AND deleted_at IS NULL`,
      [packageId, principal.accountId, principal.workspaceId, kind]
    )
    if (!row) throw new HttpError(404, 'package_not_found')
    return mapPackage(row)
  }

  async findId(principal: Principal, kind: PackageKind, name: string): Promise<string> {
    const [row] = await this.database.query(
      `SELECT id FROM package_records
       WHERE owner_id = ? AND workspace_id = ? AND kind = ? AND name = ? AND deleted_at IS NULL`,
      [principal.accountId, principal.workspaceId, kind, name]
    )
    if (!row) throw new HttpError(404, 'package_not_found')
    return textField(row.id)
  }

  async details(principal: Principal, packageId: string, kind: PackageKind): Promise<PackageDetails> {
    const record = await this.owned(principal, packageId, kind)
    const versions = await this.database.query(
      'SELECT * FROM package_versions WHERE package_id = ? ORDER BY created_at DESC',
      [packageId]
    )
    const shares = await this.database.query(
      'SELECT * FROM shares WHERE package_id = ? AND owner_id = ? AND revoked_at IS NULL ORDER BY created_at DESC',
      [packageId, principal.accountId]
    )
    return {
      id: record.id,
      name: record.name,
      description: record.description,
      createdAt: new Date(record.createdAt).toISOString(),
      canManage: true,
      versions: versions.map((row) => clientVersion(mapVersion(row), kind)),
      management: {
        shares: shares.map(mapShare).map((share) => ({
          id: share.id,
          url: share.url,
          pinnedVersionId: share.pinnedVersionId,
          createdAt: new Date(share.createdAt).toISOString(),
          ...(share.expiresAt ? { expiresAt: new Date(share.expiresAt).toISOString() } : {})
        }))
      }
    }
  }

  async remove(principal: Principal, packageId: string, kind: PackageKind): Promise<void> {
    await this.owned(principal, packageId, kind)
    await this.database.transaction(async (database) => {
      await database.query('UPDATE package_records SET deleted_at = ? WHERE id = ?', [
        Date.now(),
        packageId
      ])
      await database.query('UPDATE shares SET revoked_at = ? WHERE package_id = ? AND revoked_at IS NULL', [
        Date.now(),
        packageId
      ])
    })
  }
}
