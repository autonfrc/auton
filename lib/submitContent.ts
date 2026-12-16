import { supabase } from './supabase'
import { readFnPayload } from './fnError'

type SubmitResult = {
  mod_status: 'approved' | 'pending' | 'removed'
  id?: string
  message?: string
  // No longer sent by submit-content (self-harm text is now rejected with a 400 and
  // a support notice, see supabase/functions/_shared/contentFilter.ts). Kept only so
  // the frozen board/new.tsx, which still reads it, keeps compiling.
  resources?: { message: string; line: string; chat: string }
  error?: string
  // Set when the keyword filter rejected the text (a 400 from submit-content), so
  // the caller can show the matching notice via guardContentError(result).
  category?: string
}

// Calls the submit-content Edge Function and returns its result.
//
// There is deliberately NO fallback to a direct client insert. This used to fall
// back on ANY function error, not just "not deployed" — so a 403 (not permitted),
// a 429 (posting too quickly) or a refusal such as the Board being disabled was
// swallowed, the user never saw the reason, and the content was inserted straight
// into the table without the rate limit or the moderation pipeline. The function
// is the only sanctioned write path (CLAUDE.md); if it refuses, that refusal is
// the answer and the user should see it.
//
// functions.invoke() resolves a non-2xx response to `{ data: null, error }` and
// leaves the server's JSON body unread on error.context, so the message is
// recovered with readFnPayload rather than showing the generic
// "Edge Function returned a non-2xx status code".
export async function submitContent(body: Record<string, unknown>): Promise<SubmitResult> {
  const { data, error: fnError } = await supabase.functions.invoke('submit-content', { body })

  if (!fnError) return data as SubmitResult

  const payload = await readFnPayload(data, fnError)
  const message = typeof payload?.error === 'string' ? payload.error : fnError.message
  return {
    mod_status: 'pending',
    error: message,
    category: typeof payload?.category === 'string' ? payload.category : undefined,
  }
}
