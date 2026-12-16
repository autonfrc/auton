// Email codes (owner, 2026-11-16): sign-up confirmation and password reset are
// 6-digit codes typed into the app, never links. School email scanners
// (Barracuda, Microsoft Defender) open every link in an email before the
// person sees it, which used a confirmation link up and confirmed an account
// nobody had opened; a code can only be used by someone who reads it.
import { networkFailureMessage } from './authError'

/** Digits in a Supabase email code (Auth > Email OTP length must be 6). */
export const OTP_LENGTH = 6
/** Longest code accepted: a safety net while the Auth setting still says 8 (it did on 2026-11-16). */
export const OTP_MAX_LENGTH = 8

/** Seconds between Resend presses. */
export const RESEND_COOLDOWN_S = 60

/** Keep only digits, at most OTP_MAX_LENGTH: a pasted "123 456" or "Code: 123456" works. */
export function normalizeOtp(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, OTP_MAX_LENGTH)
}

/** Exactly OTP_LENGTH digits: the field submits itself. */
export function isCompleteOtp(code: string): boolean {
  return new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code)
}

/** What VERIFY accepts: OTP_LENGTH to OTP_MAX_LENGTH digits. */
export function isAcceptableOtp(code: string): boolean {
  return new RegExp(`^\\d{${OTP_LENGTH},${OTP_MAX_LENGTH}}$`).test(code)
}

/** A clear message for a failed verify or resend. Never the raw Auth text. */
export function otpErrorMessage(err: unknown): string {
  const net = networkFailureMessage(err)
  if (net) return net
  const e = (err ?? {}) as { status?: number; code?: string; message?: string }
  if (e.status === 429 || e.code === 'over_email_send_rate_limit' || e.code === 'over_request_rate_limit' || /rate limit|too many/i.test(e.message ?? '')) {
    return 'Too many tries. Wait a few minutes, then try again.'
  }
  // Auth answers a wrong code and an expired one the same way (otp_expired, 403).
  if (e.code === 'otp_expired' || e.code === 'otp_disabled' || /expired|invalid/i.test(e.message ?? '')) {
    return 'That code is wrong or has expired. Check the newest email from AUTON, or press Resend for a new code.'
  }
  if (/captcha/i.test(e.message ?? '')) return 'The security check failed. Please try again.'
  return 'Something went wrong. Please try again.'
}
