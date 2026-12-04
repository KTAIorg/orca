import { marked } from 'marked'

const PAGE_STYLE = `
  body { max-width: 860px; margin: 40px auto; padding: 0 20px; font: 16px/1.65 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #202124; }
  img { max-width: 100%; } pre { overflow-x: auto; padding: 16px; background: #f5f5f5; }
  table { border-collapse: collapse; } td, th { border: 1px solid #d0d0d0; padding: 6px 10px; }
`

function escapeAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll("'", '&#39;')
}

function safeUrl(value: string, image: boolean): string | null {
  try {
    const parsed = new URL(value, 'https://artifact.invalid')
    if (parsed.username || parsed.password) return null
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || (!image && parsed.protocol === 'mailto:')) {
      return value
    }
    if (image && /^data:image\/(?:png|gif|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value)) {
      return value
    }
    return null
  } catch {
    return null
  }
}

const renderer = new marked.Renderer()
renderer.html = () => ''
renderer.link = function ({ href, title, tokens }) {
  const text = this.parser.parseInline(tokens)
  const safe = safeUrl(href, false)
  if (!safe) return text
  return `<a href="${escapeAttribute(safe)}"${title ? ` title="${escapeAttribute(title)}"` : ''} target="_blank" rel="noopener noreferrer nofollow">${text}</a>`
}
renderer.image = ({ href, title, text }) => {
  const safe = safeUrl(href, true)
  if (!safe) return escapeAttribute(text)
  return `<img src="${escapeAttribute(safe)}" alt="${escapeAttribute(text)}"${title ? ` title="${escapeAttribute(title)}"` : ''}>`
}

export function renderMarkdownArtifact(markdown: string): string {
  const rendered = marked.parse(markdown, { async: false, breaks: true, gfm: true, renderer })
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${PAGE_STYLE}</style></head><body>${rendered}</body></html>`
}

export function publicArtifactHeaders(contentType: 'text/html' | 'text/markdown'): Record<string, string> {
  return {
    'cache-control': 'no-store',
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy':
      contentType === 'text/html'
        ? "sandbox allow-scripts allow-forms allow-popups; default-src https: data: blob:; script-src 'unsafe-inline' https:; object-src 'none'; base-uri 'none'; form-action https:"
        : "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff'
  }
}
