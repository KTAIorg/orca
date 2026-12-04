import type { BotSharedVersion } from '../../../../src/main/bots/sharing/bot-share-contract.js'
import type { SkillCloudVersion } from '../../../../src/shared/skills/sharing/skill-cloud-contract.js'

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

type ShareLandingInput = {
  id: string
  downloadUrl: string
} & (
  | { kind: 'bot'; version: BotSharedVersion }
  | { kind: 'skill'; version: SkillCloudVersion }
)

export function shareLandingPage(input: ShareLandingInput): string {
  const name = input.kind === 'bot' ? input.version.manifest.displayName : 'name' in input.version.manifest ? input.version.manifest.name : input.version.manifest.bundleName
  const title = escapeHtml(name)
  const description = escapeHtml(input.version.description)
  const kind = input.kind === 'bot' ? 'bots' : 'skills'
  const orcaUrl = `orca://${kind}/share/${encodeURIComponent(input.id)}`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Orca share</title><style>body{max-width:680px;margin:64px auto;padding:0 24px;font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#202124}main{border:1px solid #ddd;border-radius:16px;padding:32px}p{color:#555}a{display:inline-block;margin:8px 12px 0 0;padding:10px 16px;border-radius:8px;background:#171717;color:#fff;text-decoration:none}a.secondary{background:#eee;color:#171717}small{display:block;margin-top:20px;color:#777}</style></head><body><main><h1>${title}</h1><p>${description}</p><p>Shared Orca ${input.kind === 'bot' ? 'bot' : 'skill package'} · ${escapeHtml(input.version.versionId)}</p><a href="${orcaUrl}">Open in Orca</a><a class="secondary" href="${input.downloadUrl}">Download package</a><small>Only the explicitly published version is available through this link.</small></main></body></html>`
}
