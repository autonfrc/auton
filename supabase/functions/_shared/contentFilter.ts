// AUTON's keyword filter: one place that decides whether user text is
// refused (profanity, slurs), refused and flagged (harassment aimed at someone
// else) or saved and flagged (first-person self-harm wording). The database
// mirrors it (content_keyword_category, safety_text_check). The word and phrase
// lists live in filterTerms.ts, which ships empty in the public repository:
// add your own lists there and in the database functions.

import {
  ACCIDENT_AFTER, ACCIDENT_BEFORE, NEGATED, PROFANITY, SLURS, SAFETY_PHRASES,
  SUICIDE_WORDS, FIRST_PERSON, SUICIDE_NOT_BEFORE, FIRST_PERSON_WINDOW, BLOCKED_WORDS,
} from './filterTerms.ts'
import { resultForCategory, type FilterCategory, type FilterResult } from './filterResults.ts'

export { BLOCKED_WORDS, SAFETY_PHRASES, SUICIDE_WORDS, FIRST_PERSON, SUICIDE_NOT_BEFORE } from './filterTerms.ts'
export type { SafetyPhrase } from './filterTerms.ts'
export { resultForCategory, SUPPORT_CARD_TEXT, HARASSMENT_TEXT, type FilterCategory, type FilterResult } from './filterResults.ts'

const SELF_HARM_RESULT = resultForCategory('self_harm')
const HARASSMENT_RESULT = resultForCategory('harassment')
const SLUR_RESULT = resultForCategory('slur')
const PROFANITY_RESULT = resultForCategory('profanity')
const SAFETY_LEET: Record<string, string> = {
  '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's',
}

/**
 * Text as the safety check sees it, as word lists: lower case, accents and
 * zero-width characters removed, apostrophes dropped, character swaps undone in
 * words that contain a letter, everything else that is not a letter or digit
 * turned into a space, and runs of three or more single letters joined
 * (example omitted)
 * ("kiiill" -> "kil"); a phrase is compared squeezed against it too.
 * The database's safety_words() does exactly the same.
 */
export function safetyWords(text: string): { words: string[]; squeezed: string[] } {
  let s = normalize(text).replace(/['‘’`]/g, '')
  s = s
    .split(/(\s+)/)
    .map((tok) => (/[a-z]/.test(tok) && /[0-9@$]/.test(tok)
      ? tok.replace(/[0-9@$]/g, (c) => SAFETY_LEET[c] ?? c)
      : tok))
    .join('')
  const raw = s.replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)
  const words: string[] = []
  let run: string[] = []
  const flush = () => {
    if (run.length >= 3) words.push(run.join(''))
    else words.push(...run)
    run = []
  }
  for (const w of raw) {
    if (w.length === 1 && /[a-z]/.test(w)) run.push(w)
    else { flush(); words.push(w) }
  }
  flush()
  return { words, squeezed: words.map(squeeze) }
}

function squeeze(word: string): string {
  return word.replace(/(.)\1+/g, '$1')
}

function phraseAt(words: string[], at: number, parts: string[]): boolean {
  for (let k = 0; k < parts.length; k++) if (words[at + k] !== parts[k]) return false
  return true
}

function neighbourBlocks(word: string | undefined, list: string[] | undefined): boolean {
  if (!word || !list) return false
  return list.includes(word) || (list.includes('#') && /^[0-9]+$/.test(word))
}

/**
 * The safety check. Harassment wins over self-harm when a text has both.
 * Returns the category and the list entry that matched, or null.
 */
export function detectSafety(text: string | null | undefined): { category: 'self_harm' | 'harassment'; phrase: string } | null {
  if (!text || typeof text !== 'string') return null
  const { words, squeezed } = safetyWords(text)
  let selfHarm: string | null = null
  for (const entry of SAFETY_PHRASES) {
    const parts = entry.phrase.split(' ')
    const sparts = parts.map(squeeze)
    for (let i = 0; i + parts.length <= words.length; i++) {
      const hit = phraseAt(words, i, parts) || phraseAt(squeezed, i, sparts)
      if (!hit) continue
      if (neighbourBlocks(words[i - 1], entry.notAfter)) continue
      if (neighbourBlocks(words[i + parts.length], entry.notBefore)) continue
      if (entry.category === 'harassment') return { category: 'harassment', phrase: entry.phrase }
      if (!selfHarm) selfHarm = entry.phrase
    }
  }
  if (!selfHarm) {
    for (let i = 0; i < words.length; i++) {
      if (!SUICIDE_WORDS.includes(words[i])) continue
      if (SUICIDE_NOT_BEFORE.includes(words[i + 1] ?? '')) continue
      const before = words.slice(Math.max(0, i - FIRST_PERSON_WINDOW), i)
      if (before.some((w) => FIRST_PERSON.includes(w))) { selfHarm = words[i] + ' (first person)'; break }
    }
  }
  return selfHarm ? { category: 'self_harm', phrase: selfHarm } : null
}

// One combined, whole-word, case-insensitive pattern per category. Spaces and
// hyphens inside a phrase match any run of spaces, hyphens, dots or underscores.
function buildPattern(words: string[]): RegExp {
  const alts = words
    .slice()
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s-]+/g, '[\\s._-]*'))
  return new RegExp('\\b(?:' + alts.join('|') + ')\\b', 'i')
}

const SLUR_RE = buildPattern(SLURS)
const PROFANITY_RE = buildPattern(PROFANITY)

const LEET: Record<string, string> = {
  '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's',
}

// Lowercase, strip accents and zero-width characters.
function normalize(text: string): string {
  let s = text.toLowerCase()
  try { s = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '') } catch { /* very old engines */ }
  return s.replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
}

// Undo character swaps, but only in tokens that contain a letter, so "455" and
// (example omitted)
function deLeet(text: string): string {
  return text
    .split(/(\s+)/)
    .map((tok) => (/[a-z]/.test(tok) && /[0-9@$]/.test(tok)
      ? tok.replace(/[0-9@$]/g, (c) => LEET[c] ?? c)
      : tok))
    .join('')
}

/**
 * Check one piece of text. Harassment first (blocked), then slurs and profanity
 * (blocked), then self-harm (NOT blocked: a support card). Never throws.
 */
export function checkContent(text: string | null | undefined): FilterResult {
  if (!text || typeof text !== 'string') return { blocked: false }
  const safety = detectSafety(text)
  if (safety?.category === 'harassment') return HARASSMENT_RESULT

  const plain = normalize(text)
  const swapped = deLeet(plain)
  if (SLUR_RE.test(plain) || SLUR_RE.test(swapped)) return SLUR_RESULT
  if (PROFANITY_RE.test(plain) || PROFANITY_RE.test(swapped)) return PROFANITY_RESULT

  return safety?.category === 'self_harm' ? SELF_HARM_RESULT : { blocked: false }
}

/**
 * Check several fields. Harassment wins, then the first other blocked result;
 * if nothing is blocked but a field is self-harm, its support card.
 */
export function checkAll(texts: Array<string | null | undefined>): FilterResult {
  let firstBlocked: FilterResult | null = null
  let support: FilterResult | null = null
  for (const t of texts) {
    const r = checkContent(t)
    if (r.category === 'harassment') return r
    if (r.blocked && !firstBlocked) firstBlocked = r
    if (!r.blocked && r.category === 'self_harm') support = r
  }
  return firstBlocked ?? support ?? { blocked: false }
}
