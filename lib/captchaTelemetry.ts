// Captcha measurements for the anonymous error reports (owner, 2026-11-24):
// coarse timing buckets and Turnstile's error code, nothing else.

/** Coarse load-time buckets for the report (no exact timings). */
export function timingBucket(ms: number): string {
  const s = ms / 1000
  return s < 1 ? 'under 1s' : s < 2 ? '1-2s' : s < 5 ? '2-5s' : s < 10 ? '5-10s'
    : s < 20 ? '10-20s' : s < 40 ? '20-40s' : 'over 40s'
}

/** A Turnstile error code as "error c110600" (digits only; the letter keeps the scrubbers from replacing it). */
export function errorLabel(code: unknown): string {
  const d = String(code ?? '').replace(/\D/g, '').slice(0, 6)
  return d ? `error c${d}` : 'error unknown'
}
