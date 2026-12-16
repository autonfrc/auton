// Keyword filter, app side: notice texts and error mapping only (owner,
// 2026-12-10). The word lists and the matcher are server-only
// (supabase/functions/_shared/contentFilter.ts + filterTerms.ts); the app asks
// the check-text Edge Function through lib/contentGuard.ts. Never import
// contentFilter.ts or filterTerms.ts from app code: lib/__tests__/filterPrivacy.test.ts
// fails if anything under app/, components/ or lib/ does.
import { resultForCategory, type FilterCategory } from '../supabase/functions/_shared/filterResults'

export {
  resultForCategory,
  SUPPORT_CARD_TEXT,
  HARASSMENT_TEXT,
  type FilterCategory,
  type FilterResult,
} from '../supabase/functions/_shared/filterResults'

export interface ContentErrorInfo {
  /** True when the error is a keyword-filter rejection (DB trigger or submit-content). */
  blocked: boolean
  /** True for self_harm: show the Support notice (988 and other resources), not a rule notice. */
  showSupport: boolean
  /** Text fit to show the user. The filter's own wording when blocked, else the original error text. */
  message: string
  category?: FilterCategory
}

// Migration 117's trigger raises exactly `Content not allowed: <category>` (SQLSTATE
// P0001), which PostgREST returns as error.message.
const DB_CONTENT_ERROR = /Content not allowed:\s*(profanity|slur|self_harm|harassment)\b/i

const CATEGORIES: readonly string[] = ['profanity', 'slur', 'self_harm', 'harassment']

function errorText(error: unknown): string {
  if (!error) return ''
  if (typeof error === 'string') return error
  const e = error as { message?: unknown; error?: unknown }
  if (typeof e.message === 'string') return e.message
  if (typeof e.error === 'string') return e.error
  return ''
}

/**
 * Classify a failed write. Recognises both places the filter can reject text:
 *   - the database trigger (migration 117): a PostgREST error whose message is
 *     "Content not allowed: <category>"
 *   - submit-content: a 400 whose body carries `category` (see lib/submitContent.ts)
 * Pure: it only inspects the error. lib/contentGuard.ts `guardContentError()` is
 * the wrapper that also shows the modal.
 */
export function handleContentError(error: any): ContentErrorInfo {
  const text = errorText(error)

  let category: FilterCategory | undefined
  const m = DB_CONTENT_ERROR.exec(text)
  if (m) category = m[1].toLowerCase() as FilterCategory
  else if (error && typeof error === 'object' && CATEGORIES.includes((error as { category?: string }).category ?? '')) {
    category = (error as { category: FilterCategory }).category
  }

  if (!category) return { blocked: false, showSupport: false, message: text }
  const notice = resultForCategory(category)
  return {
    blocked: true,
    showSupport: category === 'self_harm',
    message: notice.reason ?? 'This text cannot be saved.',
    category,
  }
}
