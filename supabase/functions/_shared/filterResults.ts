// The keyword filter's results and notice texts, with no word lists (owner,
// 2026-12-10). Safe for the app bundle: lib/contentFilter.ts and the content
// guard import this, never contentFilter.ts or filterTerms.ts. The check itself
// runs on the server (the check-text Edge Function and the database triggers).

export type FilterCategory = 'profanity' | 'slur' | 'self_harm' | 'harassment'

export interface FilterResult {
  /** True when the text must not be saved (profanity, slur, harassment). Self-harm is NOT blocked. */
  blocked: boolean
  /** Human-readable, shown to the user. */
  reason?: string
  category?: FilterCategory
  /** Short heading for the notice. Differs for self_harm. */
  title?: string
  /** Extra lines shown under the reason (crisis resources for self_harm). */
  support?: string[]
}


// Shown privately to the sender. The text is fixed by the owner (CTO feedback
// Phase 5) and must NOT say that anyone was notified.
export const SUPPORT_CARD_TEXT =
  "If you're struggling, you're not alone. Call or text 988 (Suicide & Crisis Lifeline). " +
  "If you're in immediate danger, call 911."

const SELF_HARM_RESULT: FilterResult = {
  blocked: false,
  category: 'self_harm',
  title: "You're Not Alone",
  reason: SUPPORT_CARD_TEXT,
}

export const HARASSMENT_TEXT = "This wasn't sent because it breaks your team's rules."

const HARASSMENT_RESULT: FilterResult = {
  blocked: true,
  category: 'harassment',
  title: 'Not Sent',
  reason: HARASSMENT_TEXT,
}

const SLUR_RESULT: FilterResult = {
  blocked: true,
  category: 'slur',
  title: 'Content Not Allowed',
  reason: 'This text contains a slur and cannot be saved.',
}

const PROFANITY_RESULT: FilterResult = {
  blocked: true,
  category: 'profanity',
  title: 'Content Not Allowed',
  reason: 'This text contains profanity and cannot be saved.',
}

/**
 * The notice for a category, for callers that learn the category some other way
 * than by scanning text (the database trigger in migration 117 reports it in an
 * error message). Same objects checkContent returns, so the wording cannot drift.
 */
export function resultForCategory(category: FilterCategory): FilterResult {
  if (category === 'self_harm') return SELF_HARM_RESULT
  if (category === 'harassment') return HARASSMENT_RESULT
  return category === 'slur' ? SLUR_RESULT : PROFANITY_RESULT
}
