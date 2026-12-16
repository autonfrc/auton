// Turns a network-level failure of an auth request into a sentence a person can act on.
//
// When the browser cannot complete the request at all, there is no server message to
// show: fetch() rejects with TypeError "Failed to fetch" (Chrome), "Load failed"
// (Safari) or "NetworkError when attempting to fetch resource." (Firefox), and
// supabase-js hands that string back as an AuthRetryableFetchError. Two real causes:
//
//   - the device is offline;
//   - the Cloudflare WAF in front of Supabase refused the request. An email that
//     contains SQL such as "DROP TABLE" gets a 403 with no CORS headers, which the
//     browser reports exactly like a dropped connection. Nothing reached the database.
//
// Neither raw string means anything to a user, so the auth forms route every error
// through here first. Returns null for an ordinary server-authored error (wrong
// password, email not confirmed, captcha refused), which the caller shows as before.

export const OFFLINE_MESSAGE = 'You appear to be offline.'
export const BLOCKED_REQUEST_MESSAGE =
  "We couldn't process that request. Check your email for unusual characters and try again."

const NETWORK_ERROR_TEXT = /failed to fetch|load failed|networkerror|network request failed|fetch failed/i

export function networkFailureMessage(error: unknown): string | null {
  if (!error) return null
  const e = error as { name?: unknown; message?: unknown }
  const name = typeof e.name === 'string' ? e.name : ''
  const message = typeof e.message === 'string' ? e.message : ''
  const isNetworkLevel =
    error instanceof TypeError ||
    name === 'AuthRetryableFetchError' ||
    NETWORK_ERROR_TEXT.test(message)
  if (!isNetworkLevel) return null
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false
  return offline ? OFFLINE_MESSAGE : BLOCKED_REQUEST_MESSAGE
}
