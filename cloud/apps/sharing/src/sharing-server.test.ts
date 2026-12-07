import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openInMemoryCloudDatabase, type CloudDatabase } from '@orca-cloud/cloud-database/cloud-database'
import { createSkillPackageArchive } from '../../../../src/main/skills/package-archive/skill-package-creation.js'
import { writeBotPackageArchive } from '../../../../src/main/bots/sharing/bot-package-archive.js'
import { createSkillBundleArchive } from '../../../../src/main/skills/bundle-archive/skill-bundle-creation.js'
import { readSharingConfig, type SharingConfig } from './config.js'
import { KtIdentityClient } from './identity.js'
import { MemoryObjectStore } from './object-store.js'
import { createSharingServer } from './server.js'
import { sharingSchemaStatements } from './schema.js'

function sha256(body: Buffer): string {
  return createHash('sha256').update(body).digest('hex')
}

describe('KT Orca sharing API', () => {
  let root: string
  let identityServer: Server
  let database: CloudDatabase
  let config: SharingConfig
  let app: ReturnType<typeof createSharingServer>['app']
  let metricsApp: ReturnType<typeof createSharingServer>['metricsApp']
  let allowShare: boolean

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-sharing-server-'))
    allowShare = true
    identityServer = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const input = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : {}
      const other = req.headers.authorization === 'Bearer other-token'
      const accountId = other ? 'kt-account-2' : 'kt-account-1'
      const answer = (value: unknown, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(value))
      }
      if (req.url === '/identity/v1/auth/introspect') {
        answer(
          req.headers.authorization
            ? { active: true, principalKind: 'user', accountId, subject: accountId, accountNo: 'KT-001' }
            : { active: false },
          req.headers.authorization ? 200 : 401
        )
        return
      }
      if (req.url === '/identity/v1/authz/can') {
        answer({ allow: allowShare && input.action === 'share' && input.workspace !== 'ws-other', dataScope: 'self' })
        return
      }
      if (req.url === '/identity/v1/account/me') {
        answer({
          account: { id: accountId, accountNo: 'KT-001', displayName: 'Test User' },
          profile: { email: 'person@example.test' },
          organizations: [
            { workspaceId: 'ws-dev', workspaceName: 'Development', status: 'active', membershipStatus: 'active' }
          ]
        })
        return
      }
      answer({ code: 'not_found' }, 404)
    })
    await new Promise<void>((resolve) => identityServer.listen(0, '127.0.0.1', resolve))
    const address = identityServer.address()
    if (address === null || typeof address === 'string') throw new Error('expected TCP address')
    const identityBaseUrl = `http://127.0.0.1:${address.port}`
    config = readSharingConfig({
      NODE_ENV: 'test',
      KT_IDENTITY_BASE_URL: identityBaseUrl,
      ORCA_SHARE_API_ORIGIN: 'https://api.test',
      ORCA_SHARE_PUBLIC_ORIGIN: 'https://share.test',
      ORCA_SHARE_METRICS_TOKEN: 'metrics-test',
      ORCA_SHARE_TRUSTED_PROXY_HOPS: '0'
    })
    database = await openInMemoryCloudDatabase(sharingSchemaStatements(false))
    const server = createSharingServer({
      database,
      config,
      objects: new MemoryObjectStore(),
      identity: new KtIdentityClient(identityBaseUrl)
    })
    app = server.app
    metricsApp = server.metricsApp
  })

  afterEach(async () => {
    await database.close()
    await rm(root, { recursive: true, force: true })
    identityServer.closeAllConnections()
    await new Promise<void>((resolve) => identityServer.close(() => resolve()))
  })

  function request(
    path: string,
    options: { method?: string; body?: unknown; token?: string; idempotency?: string; editToken?: string; profileId?: string } = {}
  ): Promise<Response> {
    const token = options.token ?? 'test-token'
    const form = options.body instanceof FormData
    return Promise.resolve(app.request(path, {
      method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(options.profileId
          ? { 'x-orca-profile-id': options.profileId }
          : token === 'other-token'
            ? { 'x-orca-profile-id': 'kt-identity:kt-account-2' }
            : { 'x-orca-profile-id': 'kt-identity:kt-account-1' }),
        ...(options.editToken ? { 'x-orca-edit-token': options.editToken } : {}),
        ...(options.idempotency ? { 'idempotency-key': options.idempotency } : {}),
        ...(options.body !== undefined && !form ? { 'content-type': 'application/json' } : {})
      },
      ...(options.body === undefined
        ? {}
        : { body: options.body instanceof FormData ? options.body : JSON.stringify(options.body) })
    }))
  }

  async function createSkillArchive() {
    const source = join(root, 'skill-source')
    await mkdir(source, { recursive: true })
    await writeFile(
      join(source, 'SKILL.md'),
      '---\nname: demo-skill\ndescription: Demo skill\n---\n# Demo\n'
    )
    return createSkillPackageArchive({
      sourceDirectory: source,
      archivePath: join(root, 'skill.tar.gz'),
      packageId: 'skill-package-1',
      versionId: 'skill-version-1',
      createdAt: '2026-12-04T00:00:00.000Z'
    })
  }

  async function createBotArchive() {
    const source = join(root, 'bot-source')
    await mkdir(join(source, 'dev.orca.bot-sharing'), { recursive: true })
    await writeFile(
      join(source, 'dev.orca.bot-sharing', 'bot.json'),
      JSON.stringify({
        schemaVersion: 1,
        name: 'Test Bot',
        purpose: 'Safe test bot',
        agentHint: 'claude',
        skills: [],
        tools: [],
        connectors: [],
        schedules: [],
        eventSuggestions: [],
        memory: []
      })
    )
    await writeFile(join(source, 'SOUL.md'), '# Test Bot\n')
    return writeBotPackageArchive({
      contentDirectory: source,
      archivePath: join(root, 'bot.tar.gz'),
      packageId: 'bot-package-1',
      versionId: 'bot-version-1',
      name: 'bot-test',
      displayName: 'Test Bot',
      description: 'Safe test bot',
      createdAt: '2026-12-04T00:00:00.000Z'
    })
  }

  async function publish(archive: { archivePath: string; archiveSha256: string; compressedBytes: number }, idempotency = 'package-upload-1') {
    const body = await readFile(archive.archivePath)
    const created = await request('/v1/skill-packages/uploads', {
      idempotency,
      body: { expectedArchiveSha256: sha256(body), expectedCompressedBytes: body.byteLength }
    })
    expect(created.status).toBe(201)
    const { upload } = await created.json()
    const form = new FormData()
    form.set('upload_token', upload.policy.fields.upload_token)
    form.set('file', new File([body], 'package.tar.gz', { type: 'application/vnd.orca.skill+tar+gzip' }))
    const uploaded = await request(upload.policy.url, { method: 'POST', body: form })
    expect(uploaded.status).toBe(204)
    const finalized = await request(`/v1/skill-packages/uploads/${upload.id}/finalize`, {
      idempotency: upload.id,
      body: { releaseNotes: '' }
    })
    expect(finalized.status).toBe(201)
    const { version } = await finalized.json()
    return { upload, version, body }
  }

  it('publishes and revokes sanitized artifacts with idempotent ownership', async () => {
    const write = {
      content: '# Hello\n<script>alert(1)</script>\n[example](https://example.com)',
      contentType: 'text/markdown',
      fileName: 'note.md',
      title: 'Note'
    }
    const [first, repeated] = await Promise.all([
      request('/v1/artifacts', { idempotency: 'artifact-one', body: write }),
      request('/v1/artifacts', { idempotency: 'artifact-one', body: write })
    ])
    expect(first.status).toBe(201)
    expect(repeated.status).toBe(201)
    const created = await first.json()
    const replay = await repeated.json()
    expect(replay.artifact.slug).toBe(created.artifact.slug)
    expect(replay.editToken).toBe(created.editToken)
    const publicRead = await request(`/a/${created.artifact.slug}`)
    const html = await publicRead.text()
    expect(html).toContain('<h1>Hello</h1>')
    expect(html).toContain('https://example.com')
    expect(html).not.toContain('<script>')
    expect(publicRead.headers.get('content-security-policy')).toContain("default-src 'none'")

    const updated = await request(`/v1/artifacts/${created.artifact.slug}`, {
      method: 'PUT',
      body: { ...write, content: '## Updated' },
      token: 'test-token',
      editToken: replay.editToken
    })
    expect(updated.status).toBe(200)
    const forbidden = await request(`/v1/artifacts/${created.artifact.slug}`, {
      method: 'DELETE',
      token: 'other-token'
    })
    expect(forbidden.status).toBe(404)
    expect((await request(`/a/${created.artifact.slug}`)).status).toBe(200)
    expect(
      (
        await request(`/v1/artifacts/${created.artifact.slug}`, {
          method: 'DELETE',
          token: 'test-token',
          editToken: replay.editToken
        })
      ).status
    ).toBe(204)
    expect((await request(`/a/${created.artifact.slug}`)).status).toBe(404)

    const list = await request('/v1/artifacts')
    expect((await list.json()).artifacts).toHaveLength(0)
    expect((await request('/metrics')).status).toBe(401)
    const metrics = await request('/metrics', { token: 'metrics-test' })
    expect(metrics.status).toBe(200)
    expect(await metrics.text()).toContain('orca_sharing_service_info')
    expect((await metricsApp.request('/metrics')).status).toBe(401)
    const separateMetrics = await metricsApp.request('/metrics', {
      headers: { authorization: 'Bearer metrics-test' }
    })
    expect(separateMetrics.status).toBe(200)
    expect(await separateMetrics.text()).toContain('orca_sharing_service_info')
    expect((await request('/ready')).status).toBe(200)
  })

  it('publishes a real skill once, serves its download and revokes the share', async () => {
    const archive = await createSkillArchive()
    const { upload, version, body } = await publish(archive)
    expect(version).toMatchObject({
      packageId: 'skill-package-1',
      versionId: 'skill-version-1',
      name: 'demo-skill',
      archiveSha256: sha256(body)
    })
    const [firstReplay, secondReplay] = await Promise.all([publish(archive), publish(archive)])
    expect(firstReplay.upload.id).toBe(upload.id)
    expect(secondReplay.upload.id).toBe(upload.id)
    expect(firstReplay.version.versionId).toBe(version.versionId)
    expect(secondReplay.version.versionId).toBe(version.versionId)
    const versions = await database.query('SELECT * FROM package_versions')
    expect(versions).toHaveLength(1)

    const shared = await request(`/v1/skill-packages/${version.packageId}/shares`, {
      idempotency: 'skill-share-1',
      body: { pinnedVersionId: version.versionId }
    })
    expect(shared.status).toBe(201)
    const { share } = await shared.json()
    expect(share.url).toBe(`https://share.test/skills/share/${share.id}`)
    const resolved = await request(`/v1/skill-shares/${share.id}`)
    expect((await resolved.json()).share.version.name).toBe('demo-skill')
    const granted = await request(`/v1/skill-shares/${share.id}/download-grants`, { body: {} })
    const download = await granted.json()
    const content = await request(download.grant.url)
    expect(content.status).toBe(200)
    expect(sha256(Buffer.from(await content.arrayBuffer()))).toBe(sha256(body))
    const landing = await request(`/skills/share/${share.id}`)
    expect(await landing.text()).toContain('demo-skill')
    expect((await request(`/v1/skill-shares/${share.id}`, { method: 'DELETE' })).status).toBe(204)
    expect((await request(`/v1/skill-shares/${share.id}`)).status).toBe(404)
    expect((await request(download.grant.url)).status).toBe(404)
  })

  it('publishes a skill bundle and resolves its shared archive', async () => {
    const source = join(root, 'bundle-source')
    await mkdir(source, { recursive: true })
    await writeFile(
      join(source, 'SKILL.md'),
      '---\nname: bundle-skill\ndescription: Bundle skill\n---\n# Bundle\n'
    )
    const archive = await createSkillBundleArchive({
      sources: [{ sourceDirectory: source }],
      archivePath: join(root, 'bundle.tar.gz'),
      packageId: 'bundle-package-1',
      versionId: 'bundle-version-1',
      bundleName: 'demo-bundle',
      description: 'Demo bundle',
      createdAt: '2026-12-04T00:00:00.000Z'
    })
    const { version, body } = await publish(archive, 'bundle-upload-1')
    expect(version.manifest.bundleName).toBe('demo-bundle')
    const created = await request(`/v1/skill-packages/${version.packageId}/shares`, {
      idempotency: 'bundle-share-1',
      body: { pinnedVersionId: version.versionId }
    })
    const { share } = await created.json()
    const resolved = await request(`/v1/skill-shares/${share.id}`)
    expect((await resolved.json()).share.version.manifest.bundleName).toBe('demo-bundle')
    const granted = await request(`/v1/skill-shares/${share.id}/download-grants`, { body: {} })
    const download = await granted.json()
    const content = await request(download.grant.url)
    expect(sha256(Buffer.from(await content.arrayBuffer()))).toBe(sha256(body))
  })

  it('publishes a real bot with one canonical share and rejects moved versions', async () => {
    const archive = await createBotArchive()
    const { version, body } = await publish(archive, 'bot-upload-1')
    expect(version.manifest.displayName).toBe('Test Bot')
    expect(version.publisher.displayName).toBe('Test User')
    const created = await request(`/v1/bot-packages/${version.packageId}/shares`, {
      idempotency: 'bot-share-1',
      body: { mode: 'canonical', pinnedVersionId: version.versionId }
    })
    expect(created.status).toBe(201)
    const { share } = await created.json()
    expect(share).toMatchObject({ pinnedVersionId: 'bot-version-1', created: true })
    const again = await request(`/v1/bot-packages/${version.packageId}/shares`, {
      idempotency: 'bot-share-2',
      body: { mode: 'canonical', pinnedVersionId: version.versionId }
    })
    expect((await again.json()).share.id).toBe(share.id)
    const moved = await request(`/v1/bot-shares/${share.id}`, {
      method: 'PATCH',
      idempotency: 'bot-repoint-1',
      body: { expectedVersionId: 'bot-version-other', pinnedVersionId: version.versionId }
    })
    expect(moved.status).toBe(409)
    const resolved = await request(`/v1/bot-shares/${share.id}`)
    expect((await resolved.json()).share.version.manifest.displayName).toBe('Test Bot')
    const granted = await request(`/v1/bot-shares/${share.id}/download-grants`, { body: {} })
    const download = await granted.json()
    const content = await request(download.grant.url)
    expect(sha256(Buffer.from(await content.arrayBuffer()))).toBe(sha256(body))
    expect((await request(`/v1/bot-shares/${share.id}`, { method: 'DELETE' })).status).toBe(204)
    expect((await request(`/v1/bot-shares/${share.id}`)).status).toBe(404)
  })

  it('refuses to pin a version that belongs to a different package', async () => {
    const first = await createSkillArchive()
    const { version } = await publish(first)
    const otherSource = join(root, 'other-skill-source')
    await mkdir(otherSource, { recursive: true })
    await writeFile(
      join(otherSource, 'SKILL.md'),
      '---\nname: other-skill\ndescription: Other skill\n---\n# Other\n'
    )
    const other = await createSkillPackageArchive({
      sourceDirectory: otherSource,
      archivePath: join(root, 'other.tar.gz'),
      packageId: 'other-package',
      versionId: 'other-version',
      createdAt: '2026-12-04T00:00:00.000Z'
    })
    await publish(other, 'other-upload')
    const response = await request(`/v1/skill-packages/${version.packageId}/shares`, {
      idempotency: 'cross-package-share',
      body: { pinnedVersionId: 'other-version' }
    })
    expect(response.status).toBe(404)
    expect((await response.json()).code).toBe('version_not_found')
  })

  it('derives capabilities from identity while leaving unconfigured relay disabled', async () => {
    const response = await request('/v1/desktop/auth/capabilities')
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.capabilities.flags).toMatchObject({
      share: true,
      'share.create': true,
      'share.manage': true,
      'artifacts.share': true,
      'relay.use': false,
      'team.member': true
    })
    expect(body.organizations).toEqual([{ orgId: 'ws-dev', name: 'Development' }])
  })

  it('fails closed when Identity cannot be reached', async () => {
    identityServer.closeAllConnections()
    await new Promise<void>((resolve) => identityServer.close(() => resolve()))
    const response = await request('/v1/artifacts', {
      idempotency: 'offline-1',
      body: { content: '# Offline', contentType: 'text/markdown', fileName: 'offline.md' }
    })
    expect(response.status).toBe(503)
    expect((await response.json()).code).toBe('identity_unavailable')
    expect(await database.query('SELECT * FROM artifact_shares')).toHaveLength(0)
  })

  it('fails closed for permissions, invalid profiles and unavailable identities', async () => {
    allowShare = false
    const write = { content: '# Denied', contentType: 'text/markdown', fileName: 'denied.md' }
    expect((await request('/v1/artifacts', { idempotency: 'denied-1', body: write })).status).toBe(403)
    expect((await request('/v1/artifacts', { idempotency: 'denied-2', body: write, token: '' })).status).toBe(401)
    allowShare = true
    const wrongProfile = await request('/v1/artifacts', {
      idempotency: 'denied-3',
      body: write,
      token: 'other-token',
      profileId: 'kt-identity:kt-account-1'
    })
    expect(wrongProfile.status).toBe(403)
    expect((await wrongProfile.json()).code).toBe('profile_mismatch')
    expect(await database.query('SELECT * FROM artifact_shares')).toHaveLength(0)
  })
})
