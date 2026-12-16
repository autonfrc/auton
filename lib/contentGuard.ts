import { handleContentError, resultForCategory, type FilterCategory, type FilterResult } from './contentFilter'
import { supabase } from './supabase'

// Pre-submit guard for user-typed text. Call it from a save handler BEFORE any
// supabase / Edge Function call:
//
//   if (!(await guardContent(title, description))) return
//
// It resolves true when the text is fine. When something is blocked it resolves
// false AND asks the modal host (components/ui/ContentGuardHost.tsx, mounted once
// at the app root) to show the notice, so no screen needs its own hook or modal.
//
// Since 2026-12-10 the check runs on the server (the check-text Edge Function):
// the word lists are not in the app. This pre-check is a UX check, not
// enforcement: the database triggers (migrations 117 and 153) and submit-content
// enforce every write. When the server cannot be reached (offline, an outage) the
// guard lets the save go ahead and the triggers decide; guardContentError() below
// maps their error to the same notice.
type Listener = (result: FilterResult) => void

let listener: Listener | null = null

/** Called by ContentGuardHost on mount/unmount. Not for screens. */
export function registerContentBlockedListener(fn: Listener | null): void {
  listener = fn
}

const CATEGORIES: readonly FilterCategory[] = ['profanity', 'slur', 'self_harm', 'harassment']
// Matches check-text's own limits; anything longer is left to the database.
const MAX_TEXTS = 200
const MAX_CHARS = 100_000

/**
 * Ask the server which filter category, if any, these texts fall into. null when
 * the texts are fine OR the server could not be reached (fail open; the database
 * still enforces). `flag: false` asks the server not to raise a harassment flag
 * (autosave: the explicit save that follows flags it once).
 */
export async function checkTexts(
  texts: Array<string | null | undefined>,
  opts: { flag?: boolean } = {},
): Promise<FilterCategory | null> {
  const list = texts.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
  if (!list.length) return null
  if (list.length > MAX_TEXTS || list.reduce((n, t) => n + t.length, 0) > MAX_CHARS) return null
  const path = typeof window !== 'undefined' && window.location ? window.location.pathname : undefined
  try {
    const { data, error } = await supabase.functions.invoke('check-text', {
      body: { texts: list, path, flag: opts.flag !== false },
    })
    if (error || !data) return null
    const category = (data as { category?: unknown }).category
    return typeof category === 'string' && (CATEGORIES as readonly string[]).includes(category) ? (category as FilterCategory) : null
  } catch {
    return null
  }
}

// harassment -> false (not saved), the "breaks your team's rules" notice; the
//               server has already raised the safety flag for the team's
//               safety contacts (a caller can only flag their own words)
// profanity / slur -> false, the "Content Not Allowed" notice
// self-harm  -> TRUE: the save goes ahead (the database raises the flag) and the
//               sender sees the private support card, which never says anyone
//               was told
export async function guardContent(...texts: Array<string | null | undefined>): Promise<boolean> {
  const category = await checkTexts(texts)
  if (!category) return true
  const result = resultForCategory(category)
  if (listener) listener(result)
  return !result.blocked
}

/** True when the category blocks a save (everything but self-harm). */
export function isBlockedCategory(category: FilterCategory | null): boolean {
  return !!category && resultForCategory(category).blocked
}

/**
 * Call in the error branch of a write that can be rejected by the database
 * keyword trigger (migration 117) or by submit-content:
 *
 *   if (error) { setError(guardContentError(error) ? '' : error.message); return }
 *
 * Returns true when the error WAS a content-filter rejection. The matching notice
 * (Support for self_harm, "Content Not Allowed" otherwise) has then already been
 * shown, so the caller must not also show the raw error text. Returns false for
 * every other error and does nothing.
 */
export function guardContentError(error: unknown): boolean {
  const info = handleContentError(error)
  if (!info.blocked || !info.category) return false
  if (listener) listener(resultForCategory(info.category))
  return true
}

/**
 * Every string inside a JSON-ish value, for fields stored as jsonb (scouting and
 * pit answers): guardContent(...collectStrings(data)). Numbers, booleans and null
 * are skipped, and so are strings that look like ids or short option codes only if
 * the caller filters them first — this returns all string leaves.
 */
export function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, out))
  else if (value && typeof value === 'object') Object.values(value as Record<string, unknown>).forEach((v) => collectStrings(v, out))
  return out
}
