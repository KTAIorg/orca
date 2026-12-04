import { randomUUID } from 'node:crypto'
import type { CloudDatabase } from '@orca-cloud/cloud-database/cloud-database'
import type { BotCloudOwnedShare, BotCloudShare, BotSharedVersion } from '../../../../src/main/bots/sharing/bot-share-contract.js'
import type { SkillCloudOwnedShare, SkillCloudShare, SkillCloudVersion } from '../../../../src/shared/skills/sharing/skill-cloud-contract.js'
import type { Principal } from './identity.js'
import { HttpError } from './http-error.js'
import type { ObjectStore } from './object-store.js'
import type { PackageCatalog } from './package-catalog.js'
import { mapShare, readVersion } from './package-catalog.js'
import { clientVersion } from './package-archive.js'
import type { ShareRecord } from './schema.js'

const DOWNLOAD_TTL_MS = 5 * 60 * 1000

type ResolvedShare = { share: ShareRecord } & (
  | { kind: 'bot'; version: BotSharedVersion }
  | { kind: 'skill'; version: SkillCloudVersion }
)

export class ShareService {
  constructor(
    private readonly database: CloudDatabase,
    private readonly catalog: PackageCatalog,
    private readonly objects: ObjectStore,
    private readonly publicOrigin: string,
    private readonly apiOrigin: string,
    private readonly now: () => number = Date.now
  ) {}

  private url(kind: 'skill' | 'bot', id: string): string {
    return `${this.publicOrigin}/${kind === 'bot' ? 'bots' : 'skills'}/share/${id}`
  }

  private view(share: ShareRecord): BotCloudShare | SkillCloudShare {
    return { id: share.id, url: share.url, ...(share.kind === 'bot' ? { pinnedVersionId: share.pinnedVersionId } : {}) }
  }

  private async latest(packageId: string): Promise<string> {
    const [row] = await this.database.query(
      'SELECT id FROM package_versions WHERE package_id = ? ORDER BY created_at DESC LIMIT 1',
      [packageId]
    )
    if (!row) throw new HttpError(404, 'version_not_found')
    return String(row.id)
  }

  async create(
    principal: Principal,
    packageId: string,
    kind: 'skill' | 'bot',
    pinnedVersionId: string | undefined,
    idempotencyKey: string
  ): Promise<(BotCloudShare & { created: boolean }) | SkillCloudShare> {
    await this.catalog.owned(principal, packageId, kind)
    const versionId = pinnedVersionId ?? (await this.latest(packageId))
    const version = await readVersion(this.database, versionId, kind)
    if (version.packageId !== packageId) throw new HttpError(404, 'version_not_found')
    if (kind === 'bot') {
      const [duplicate] = await this.database.query(
        'SELECT * FROM shares WHERE owner_id = ? AND idempotency_key = ?',
        [principal.accountId, idempotencyKey]
      )
      if (duplicate) {
        const share = mapShare(duplicate)
        if (share.revokedAt) throw new HttpError(409, 'share_revoked')
        if (share.packageId !== packageId || share.pinnedVersionId !== versionId || share.kind !== kind) {
          throw new HttpError(409, 'idempotency_conflict')
        }
        return { ...this.view(share), created: false }
      }
      return this.database.transaction(async (database) => {
        await database.lockQuotaScope(`bot-share:${packageId}`)
        const [existing] = await database.query(
          'SELECT * FROM shares WHERE package_id = ? AND canonical = 1 AND revoked_at IS NULL',
          [packageId]
        )
        if (existing) {
          await database.query('UPDATE shares SET pinned_version_id = ? WHERE id = ?', [
            versionId,
            existing.id
          ])
          return { ...this.view(mapShare(existing)), pinnedVersionId: versionId, created: false }
        }
        const share: ShareRecord = {
          id: randomUUID(),
          ownerId: principal.accountId,
          workspaceId: principal.workspaceId,
          packageId,
          kind,
          url: '',
          pinnedVersionId: versionId,
          idempotencyKey,
          canonical: true,
          createdAt: this.now(),
          expiresAt: null,
          revokedAt: null
        }
        share.url = this.url(kind, share.id)
        await database.query(
          `INSERT INTO shares (
            id, owner_id, workspace_id, package_id, kind, url, pinned_version_id,
            idempotency_key, canonical, created_at, expires_at, revoked_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            share.id,
            share.ownerId,
            share.workspaceId,
            share.packageId,
            share.kind,
            share.url,
            share.pinnedVersionId,
            share.idempotencyKey,
            1,
            share.createdAt,
            share.expiresAt,
            share.revokedAt
          ]
        )
        return { ...this.view(share), created: true }
      })
    }
    return this.database.transaction(async (database) => {
      await database.lockQuotaScope(`skill-share:${principal.accountId}:${idempotencyKey}`)
      const [duplicate] = await database.query(
      'SELECT * FROM shares WHERE owner_id = ? AND idempotency_key = ?',
      [principal.accountId, idempotencyKey]
    )
    if (duplicate) {
      const share = mapShare(duplicate)
      if (share.packageId !== packageId || share.pinnedVersionId !== versionId) {
        throw new HttpError(409, 'idempotency_conflict')
      }
      return this.view(share)
    }
    const share: ShareRecord = {
      id: randomUUID(),
      ownerId: principal.accountId,
      workspaceId: principal.workspaceId,
      packageId,
      kind,
      url: '',
      pinnedVersionId: versionId,
      idempotencyKey,
      canonical: false,
      createdAt: this.now(),
      expiresAt: null,
      revokedAt: null
    }
    share.url = this.url(kind, share.id)
    await database.query(
      `INSERT INTO shares (
        id, owner_id, workspace_id, package_id, kind, url, pinned_version_id,
        idempotency_key, canonical, created_at, expires_at, revoked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        share.id,
        share.ownerId,
        share.workspaceId,
        share.packageId,
        share.kind,
        share.url,
        share.pinnedVersionId,
        share.idempotencyKey,
        0,
        share.createdAt,
        share.expiresAt,
        share.revokedAt
      ]
    )
      return this.view(share)
    })
  }

  async repoint(
    principal: Principal,
    shareId: string,
    expectedVersionId: string,
    pinnedVersionId: string
  ): Promise<(BotCloudShare & { created: boolean }) | 'moved' | null> {
    const [row] = await this.database.query(
      'SELECT * FROM shares WHERE id = ? AND owner_id = ? AND revoked_at IS NULL',
      [shareId, principal.accountId]
    )
    if (!row) return null
    const share = mapShare(row)
    if (share.pinnedVersionId !== expectedVersionId) return 'moved'
    const version = await readVersion(this.database, pinnedVersionId, share.kind)
    if (version.packageId !== share.packageId) throw new HttpError(404, 'version_not_found')
    await this.database.query('UPDATE shares SET pinned_version_id = ? WHERE id = ?', [
      pinnedVersionId,
      shareId
    ])
    return { ...this.view({ ...share, pinnedVersionId }), pinnedVersionId, created: false }
  }

  async revoke(principal: Principal, shareId: string): Promise<boolean> {
    const [result] = await this.database.query(
      'UPDATE shares SET revoked_at = ? WHERE id = ? AND owner_id = ? AND revoked_at IS NULL',
      [this.now(), shareId, principal.accountId]
    )
    return Number(result?.changes) > 0
  }

  async list(principal: Principal, kind: 'skill' | 'bot'): Promise<(SkillCloudOwnedShare | BotCloudOwnedShare)[]> {
    const rows = await this.database.query(
      'SELECT * FROM shares WHERE owner_id = ? AND workspace_id = ? AND kind = ? AND revoked_at IS NULL ORDER BY created_at DESC',
      [principal.accountId, principal.workspaceId, kind]
    )
    const result: (SkillCloudOwnedShare | BotCloudOwnedShare)[] = []
    for (const row of rows) {
      const share = mapShare(row)
      const record = await this.catalog.owned(principal, share.packageId, kind)
      const common = {
        ...this.view(share),
        packageId: share.packageId,
        name: record.name,
        createdAt: new Date(share.createdAt).toISOString(),
        ...(share.expiresAt ? { expiresAt: new Date(share.expiresAt).toISOString() } : {})
      }
      if (kind === 'bot') {
        result.push({ ...common, canonical: share.canonical })
      } else {
        result.push({ ...common, description: record.description })
      }
    }
    return result
  }

  private async resolve(shareId: string, kind: 'skill' | 'bot', versionId?: string): Promise<ResolvedShare | 'moved' | null> {
    const [row] = await this.database.query(
      `SELECT * FROM shares WHERE id = ? AND kind = ? AND revoked_at IS NULL
       AND (expires_at IS NULL OR expires_at > ?)`,
      [shareId, kind, this.now()]
    )
    if (!row) return null
    const share = mapShare(row)
    if (versionId && versionId !== share.pinnedVersionId) return 'moved'
    const version = await readVersion(this.database, share.pinnedVersionId, kind)
    return kind === 'bot'
      ? { share, kind, version: clientVersion(version, kind) }
      : { share, kind, version: clientVersion(version, kind) }
  }

  async publicVersion(
    shareId: string,
    kind: 'skill' | 'bot',
    versionId?: string
  ): Promise<
    | { kind: 'bot'; version: BotSharedVersion }
    | { kind: 'skill'; id: string; version: SkillCloudVersion }
    | 'moved'
    | null
  > {
    const resolved = await this.resolve(shareId, kind, versionId)
    if (!resolved || resolved === 'moved') return resolved
    if (resolved.kind === 'bot') {
      return { kind: 'bot', version: resolved.version }
    }
    return { kind: 'skill', id: resolved.share.id, version: resolved.version }
  }

  async grant(shareId: string, kind: 'skill' | 'bot', versionId?: string) {
    const resolved = await this.resolve(shareId, kind, versionId)
    if (!resolved || resolved === 'moved') return resolved
    const version = await readVersion(this.database, resolved.share.pinnedVersionId, kind)
    const id = randomUUID()
    const expiresAt = this.now() + DOWNLOAD_TTL_MS
    await this.database.query(
      'INSERT INTO download_grants (id, share_id, version_id, object_key, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, shareId, version.id, version.objectKey, expiresAt, this.now()]
    )
    return {
      grant: {
        url: `${this.apiOrigin}/v1/download-contents/${id}`,
        expiresAt: new Date(expiresAt).toISOString()
      },
      version: resolved.version
    }
  }

  async grantOwnedVersion(principal: Principal, packageId: string, versionId: string) {
    await this.catalog.owned(principal, packageId, 'skill')
    const version = await readVersion(this.database, versionId, 'skill')
    if (version.packageId !== packageId) throw new HttpError(404, 'version_not_found')
    const id = randomUUID()
    const expiresAt = this.now() + DOWNLOAD_TTL_MS
    await this.database.query(
      'INSERT INTO download_grants (id, share_id, version_id, object_key, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, '', version.id, version.objectKey, expiresAt, this.now()]
    )
    return {
      grant: {
        url: `${this.apiOrigin}/v1/download-contents/${id}`,
        expiresAt: new Date(expiresAt).toISOString()
      },
      version: clientVersion(version, 'skill')
    }
  }

  async download(grantId: string): Promise<Buffer> {
    const [row] = await this.database.query(
      `SELECT g.object_key FROM download_grants g
       LEFT JOIN shares s ON s.id = g.share_id
       WHERE g.id = ? AND g.expires_at > ?
         AND (g.share_id = '' OR (s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > ?)))`,
      [grantId, this.now(), this.now()]
    )
    if (!row) throw new HttpError(404, 'download_grant_not_found')
    const object = await this.objects.get(String(row.object_key))
    return object.body
  }
}
