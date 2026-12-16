// The one place AUTON's Edge Functions call Anthropic's API (2026-11-11).
// Used by generate-ai-summary, generate-team-overview and team-overview-batch.
// Plain fetch, like the rest of the functions (imports are pinned with a
// frozen lockfile). Never pass Anthropic's error body to a client.

export const ANTHROPIC_API = 'https://api.anthropic.com/v1'
export const ANTHROPIC_VERSION = '2023-06-01'

type ContentBlock = { type?: string; text?: string }
export type ApiMessage = { content?: ContentBlock[]; stop_reason?: string | null; usage?: Record<string, unknown> }

export function anthropicHeaders(apiKey: string): Record<string, string> {
  return { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION, 'content-type': 'application/json' }
}

// One synchronous Messages API call. Returns the parsed message, or the HTTP
// status on failure (0 for a network error or timeout).
export async function createMessage(apiKey: string, params: Record<string, unknown>, timeoutMs = 60000):
  Promise<{ ok: true; message: ApiMessage } | { ok: false; status: number }> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`${ANTHROPIC_API}/messages`, {
      method: 'POST',
      headers: anthropicHeaders(apiKey),
      body: JSON.stringify(params),
      signal: ctrl.signal,
    })
    if (!res.ok) { await res.body?.cancel(); return { ok: false, status: res.status } }
    return { ok: true, message: await res.json() as ApiMessage }
  } catch {
    return { ok: false, status: 0 }
  } finally {
    clearTimeout(timer)
  }
}

// The reply's text, or null when there is none worth keeping: a refusal, a
// reply cut off at max_tokens, empty text, or text longer than maxChars.
// Blocks are read by type: a Haiku 5.5 reply can start with thinking blocks.
// A stray leading heading line and bold markers are removed (plain prose only).
export function replyText(msg: ApiMessage | null | undefined, maxChars: number): string | null {
  if (!msg || msg.stop_reason !== 'end_turn') return null
  const text = (msg.content ?? [])
    .filter((b) => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text as string)
    .join('\n')
    .replace(/^\s*#+\s+[^\n]*\n?/, '')
    .replace(/\*\*/g, '')
    .trim()
  if (!text || text.length > maxChars) return null
  return text
}
