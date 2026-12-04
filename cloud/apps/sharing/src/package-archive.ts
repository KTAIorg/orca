import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BotSharedVersion } from '../../../../src/main/bots/sharing/bot-share-contract.js'
import * as botPackageArchiveNamespace from '../../../../src/main/bots/sharing/bot-package-archive.js'
import * as botPackageTransportNamespace from '../../../../src/main/bots/sharing/bot-package-transport.js'
import type { BotTransportManifest } from '../../../../src/main/bots/sharing/bot-package-transport.js'
import * as skillBundleExtractionNamespace from '../../../../src/main/skills/bundle-archive/skill-bundle-extraction.js'
import * as skillPackageExtractionNamespace from '../../../../src/main/skills/package-archive/skill-package-extraction.js'
import * as skillPackageTarNamespace from '../../../../src/main/skills/package-archive/skill-package-tar.js'
import type { SkillCloudVersion } from '../../../../src/shared/skills/sharing/skill-cloud-contract.js'
import * as skillBundleManifestNamespace from '../../../../src/shared/skills/packages/skill-bundle-manifest.js'
import type { SkillBundleManifestV1 } from '../../../../src/shared/skills/packages/skill-bundle-manifest.js'
import * as skillPackageManifestNamespace from '../../../../src/shared/skills/packages/skill-package-manifest.js'
import type { SkillPackageManifestV1 } from '../../../../src/shared/skills/packages/skill-package-manifest.js'
import { unwrapCommonjsNamespace } from './commonjs-namespace.js'
import { HttpError } from './http-error.js'
import type { ObjectStore } from './object-store.js'
import type { VersionRecord } from './schema.js'

const { readBotPackageArchive } = unwrapCommonjsNamespace(botPackageArchiveNamespace)
const { parseBotTransportManifest } = unwrapCommonjsNamespace(botPackageTransportNamespace)
const { extractSkillBundleArchive } = unwrapCommonjsNamespace(skillBundleExtractionNamespace)
const { extractSkillPackageArchive } = unwrapCommonjsNamespace(skillPackageExtractionNamespace)
const { openSkillTarGzip, parseSkillTarHeader } = unwrapCommonjsNamespace(skillPackageTarNamespace)
const { parseSkillBundleManifest } = unwrapCommonjsNamespace(skillBundleManifestNamespace)
const { parseSkillPackageManifest } = unwrapCommonjsNamespace(skillPackageManifestNamespace)

export type PackageKind = 'skill' | 'bot'

export type ValidatedPackage = {
  packageId: string
  versionId: string
  name: string
  description: string
  packageDigest: string
  createdAt: string
} & (
  | { kind: 'skill'; manifest: SkillPackageManifestV1 | SkillBundleManifestV1 }
  | { kind: 'bot'; manifest: BotTransportManifest }
)

export function validatePackageManifest(kind: PackageKind, value: unknown): ValidatedPackage {
  if (kind === 'bot') {
    const manifest = parseBotTransportManifest(value)
    return {
      kind,
      manifest,
      packageId: manifest.packageId,
      versionId: manifest.versionId,
      name: manifest.name,
      description: manifest.description,
      packageDigest: manifest.botDigest,
      createdAt: manifest.createdAt
    }
  }
  if (value && typeof value === 'object' && 'name' in value) {
    const manifest = parseSkillPackageManifest(value)
    return {
      kind,
      manifest,
      packageId: manifest.packageId,
      versionId: manifest.versionId,
      name: manifest.name,
      description: manifest.description,
      packageDigest: manifest.packageDigest,
      createdAt: manifest.createdAt
    }
  }
  const manifest = parseSkillBundleManifest(value)
  return {
    kind,
    manifest,
    packageId: manifest.packageId,
    versionId: manifest.versionId,
    name: manifest.bundleName,
    description: manifest.description,
    packageDigest: manifest.bundleDigest,
    createdAt: manifest.createdAt
  }
}

async function archiveKind(archivePath: string): Promise<'skill' | 'bot' | 'bundle'> {
  const archive = await openSkillTarGzip(archivePath)
  try {
    const header = parseSkillTarHeader(await archive.reader.readExact(512))
    if (header?.path === 'manifest.json') return 'skill'
    if (header?.path === 'dev.orca.bot-sharing/manifest.json') return 'bot'
    if (header?.path === 'plugin.json') return 'bundle'
    throw new HttpError(400, 'package_manifest_invalid')
  } finally {
    archive.abort(new Error('archive_kind_detected'))
    await archive.archiveIdentity.catch(() => undefined)
  }
}

export async function validateAndStorePackage(
  objects: ObjectStore,
  archive: Buffer,
  expectedSha256: string,
  expectedBytes: number
): Promise<ValidatedPackage> {
  if (archive.byteLength !== expectedBytes || createHash('sha256').update(archive).digest('hex') !== expectedSha256) {
    throw new HttpError(400, 'package_archive_identity_mismatch')
  }
  const directory = await mkdtemp(join(tmpdir(), 'orca-sharing-upload-'))
  const archivePath = join(directory, 'package.tar.gz')
  try {
    await writeFile(archivePath, archive, { flag: 'wx' })
    const kind = await archiveKind(archivePath)
    if (kind === 'bot') {
      const result = await readBotPackageArchive({
        archivePath,
        destinationDirectory: join(directory, 'verified'),
        expected: { archiveSha256: expectedSha256 }
      })
      await objects.put(
        `orca/packages/${expectedSha256}.tar.gz`,
        'application/vnd.orca.skill+tar+gzip',
        archive
      )
      return validatePackageManifest('bot', result.transport)
    }
    if (kind === 'skill') {
      const result = await extractSkillPackageArchive({
        archivePath,
        destinationDirectory: join(directory, 'verified'),
        expectedArchiveSha256: expectedSha256
      })
      await objects.put(
        `orca/packages/${expectedSha256}.tar.gz`,
        'application/vnd.orca.skill+tar+gzip',
        archive
      )
      return validatePackageManifest('skill', result.manifest)
    }
    const result = await extractSkillBundleArchive({
      archivePath,
      destinationDirectory: join(directory, 'verified'),
      expectedArchiveSha256: expectedSha256
    })
    await objects.put(
      `orca/packages/${expectedSha256}.tar.gz`,
      'application/vnd.orca.skill+tar+gzip',
      archive
    )
    return validatePackageManifest('skill', result.manifest)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

export function clientVersion(record: VersionRecord, kind: 'bot'): BotSharedVersion
export function clientVersion(record: VersionRecord, kind: 'skill'): SkillCloudVersion
export function clientVersion(record: VersionRecord, kind: PackageKind): SkillCloudVersion | BotSharedVersion
export function clientVersion(record: VersionRecord, kind: PackageKind): SkillCloudVersion | BotSharedVersion {
  const parsed = validatePackageManifest(kind, record.manifest)
  if (parsed.kind === 'bot') {
    return {
      packageId: record.packageId,
      versionId: record.id,
      name: parsed.name,
      description: parsed.description,
      packageDigest: record.packageDigest,
      archiveSha256: record.archiveSha256,
      compressedBytes: record.compressedBytes,
      createdAt: parsed.createdAt,
      manifest: parsed.manifest,
      publisher: { displayName: record.publisherDisplayName },
      publishedAt: parsed.createdAt
    }
  }
  return {
    packageId: record.packageId,
    versionId: record.id,
    name: parsed.name,
    description: parsed.description,
    packageDigest: record.packageDigest,
    archiveSha256: record.archiveSha256,
    compressedBytes: record.compressedBytes,
    createdAt: parsed.createdAt,
    releaseNotes: record.releaseNotes,
    manifest: parsed.manifest
  }
}
