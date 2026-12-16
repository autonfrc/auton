// Error reports from the app (owner, 2026-11-24; migration 181). This file is
// the authority on what may be stored: whatever the app sends, only these
// scrubbed, length-capped fields reach the database. No user, team or IP.

export type ClientErrorIn = {
  type?: unknown; message?: unknown; frames?: unknown; route?: unknown
  build?: unknown; browser?: unknown; os?: unknown
}
export type ClientError = {
  type: string; message: string; frames: string; route: string; build: string; browser: string; os: string
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v : '').slice(0, max * 4)

/** Replace anything that could identify a person or a record with a placeholder. */
export function scrub(text: string): string {
  return text
    .replace(/\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g, '<email>')
    .replace(/\bhttps?:\/\/[^\s"'<>)]+/gi, '<url>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<token>')                 // JWTs
    .replace(/\b(sb[a-z]?_[\w-]{10,}|[A-Za-z0-9_-]{32,})\b/g, '<token>')  // keys, long tokens
    .replace(/\b[0-9a-f]{16,}\b/gi, '<hex>')
    .replace(/\+?\d[\d\s().-]{6,}\d/g, '<num>')                           // phone-like runs
    .replace(/\b\d{3,}\b/g, '<n>')                                         // team numbers, codes, ids
    .replace(/["'`][^"'`]{25,}["'`]/g, '"<text>"')                         // long quoted strings (typed text)
    .replace(/\s+/g, ' ')
    .trim()
}

/** /meeting/3f2c...-... -> /meeting/[id]; query and hash dropped; numbers replaced. */
export function routePattern(route: string): string {
  const path = route.split(/[?#]/)[0] || '/'
  return path.split('/').map((seg) => {
    if (!seg) return seg
    if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(seg) || /^[0-9a-f]{16,}$/i.test(seg)) return '[id]'
    if (/\d{2,}/.test(seg)) return '[n]'
    if (/@/.test(seg)) return '[x]'
    return seg.slice(0, 40)
  }).join('/').slice(0, 120)
}

/** Keep only frames from our own bundle, as file:line, at most 8. */
export function ownFrames(frames: string): string {
  return frames.split(/\n|\s\|\s/).map((l) => l.trim())
    .map((l) => l.match(/\/(_expo\/static\/js\/web\/[\w.-]+\.js):(\d+)(?::(\d+))?/))
    .filter((m): m is RegExpMatchArray => !!m)
    .slice(0, 8).map((m) => `${m[1].split('/').pop()}:${m[2]}${m[3] ? ':' + m[3] : ''}`)
    .join(' | ').slice(0, 1200)
}

const label = (v: unknown, max: number) => str(v, max).replace(/[^\w .()/-]/g, '').slice(0, max)

/** Validate and scrub a report; null when it isn't one. */
export function cleanReport(body: ClientErrorIn): ClientError | null {
  const type = label(body.type, 80) || 'Error'
  const message = scrub(str(body.message, 300)).slice(0, 300)
  if (!message && !body.frames) return null
  return {
    type, message,
    frames: ownFrames(str(body.frames, 1200)),
    route: routePattern(str(body.route, 120)),
    build: label(body.build, 40),
    browser: label(body.browser, 40),
    os: label(body.os, 40),
  }
}

export async function fingerprint(e: ClientError): Promise<string> {
  const top = e.frames.split(' | ')[0] ?? ''
  const data = new TextEncoder().encode([e.type, e.message, top, e.route].join('\u0000'))
  const hash = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
