import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { artifactRequest } from '../../artifacts/artifact-cloud-request'
import { linkOrcaProfileToCloud } from '../../orca-profiles/cloud-auth/profile-cloud-index'
import { ensureActiveOrcaProfile } from '../../orca-profiles/profile-index-store'
import { runSkillCloudOperation } from './skill-cloud-auth'
import { skillCloudRequest } from './skill-cloud-request'

let userDataPath = ''
afterEach(() => {
  if (userDataPath) {
    rmSync(userDataPath, { recursive: true, force: true })
  }
  userDataPath = ''
  vi.unstubAllGlobals()
})

describe('KT request identity context', () => {
  it('derives profile and workspace headers from the signed-in Orca profile', async () => {
    userDataPath = mkdtempSync(join(tmpdir(), 'orca-skill-context-'))
    const active = ensureActiveOrcaProfile(userDataPath)
    linkOrcaProfileToCloud(
      active.profile.id,
      {
        cloudProfileId: 'kt-identity:kt-account-1',
        userId: 'kt-account-1',
        email: 'person@example.test',
        activeOrgId: 'ws-dev',
        activeOrgName: 'Development',
        linkedAt: 1
      },
      userDataPath
    )
    let headers: Headers | undefined
    const result = await runSkillCloudOperation({
      userDataPath,
      options: { apiUrl: 'https://orca-cloud.ktyun.cc', authToken: 'test-token' },
      operation: async (token, apiUrl, context) => {
        expect(context).toEqual({ profileId: 'kt-identity:kt-account-1', workspaceId: 'ws-dev' })
        return skillCloudRequest({
          apiUrl,
          authToken: token,
          path: '/v1/skill-shares',
          ...context,
          fetcher: async (_url, init) => {
            headers = new Headers(init?.headers)
            return Response.json({ shares: [] })
          }
        })
      }
    })
    expect(result.status).toBe('ok')
    expect(headers?.get('x-orca-profile-id')).toBe('kt-identity:kt-account-1')
    expect(headers?.get('x-orca-workspace-id')).toBe('ws-dev')
  })

  it('adds the same scope to Artifact requests without putting it in the URL', async () => {
    let captured: { url: string; headers: Headers } | undefined
    vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
      captured = { url: String(url), headers: new Headers(init?.headers) }
      return Response.json({ ok: true })
    })
    await artifactRequest('https://orca-cloud.ktyun.cc', 'test-token', '', {
      method: 'POST',
      idempotencyKey: 'artifact-context',
      scope: {
        cloudUserId: 'kt-account-1',
        cloudProfileId: 'kt-identity:kt-account-1',
        cloudOrganizationId: 'ws-dev',
        apiOrigin: 'https://orca-cloud.ktyun.cc'
      }
    })
    expect(captured?.url).toBe('https://orca-cloud.ktyun.cc/v1/artifacts')
    expect(captured?.headers.get('x-orca-profile-id')).toBe('kt-identity:kt-account-1')
    expect(captured?.headers.get('x-orca-workspace-id')).toBe('ws-dev')
    expect(captured?.url).not.toContain('kt-account')
    expect(captured?.headers.get('authorization')).toBe('Bearer test-token')
  })
})
