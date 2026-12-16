/* eslint-disable @typescript-eslint/no-explicit-any */

// supabase-js `functions.invoke()` resolves to `{ data: null, error: FunctionsHttpError }`
// for ANY non-2xx response. The JSON body the Edge Function actually sent is not in
// `data` and not in `error.message` -- it sits unread on `error.context`, a Response.
// `error.message` is the generic "Edge Function returned a non-2xx status code", so
// reading `data?.error` alone silently discards every server-authored message and
// surfaces that string to the user instead.
//
// Call this instead of touching `data` directly whenever a function can return a
// meaningful 4xx body:
//
//   const { data, error } = await supabase.functions.invoke('x', { body })
//   const payload = await readFnPayload(data, error)
//   if (payload?.status === 'ok') { ... }
//   setError(payload?.error ?? 'Something went wrong.')
//
// Returns the parsed body on success or failure, or null when there is no JSON to
// read (network failure, non-JSON body). `context.json()` is single-use, so call
// this once per invoke.
export async function readFnPayload(
  data: any,
  error: any,
): Promise<Record<string, any> | null> {
  if (data && typeof data === 'object') return data as Record<string, any>

  const ctx = error?.context
  if (ctx && typeof ctx.json === 'function') {
    try {
      return await ctx.json()
    } catch {
      // Body was not JSON; fall through to null.
    }
  }
  return null
}
