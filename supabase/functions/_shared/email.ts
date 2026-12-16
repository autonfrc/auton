import { renderEmail, type EmailSpec } from './emailLayout.ts'

/** Resend body fields for an email: HTML and plain text from one spec
 *  (_shared/emailLayout.ts), or plain text alone for a string. */
export function emailBody(body: string | EmailSpec): { text: string; html?: string } {
  return typeof body === 'string' ? { text: body } : renderEmail(body)
}

// One email through Resend: HTML plus plain text from an EmailSpec (owner,
// 2026-11-19), or plain text for a string. Errors come back as a status only:
// the address is never logged.
export async function sendEmail(to: string, subject: string, body: string | EmailSpec, opts: { replyTo?: string } = {}): Promise<{ ok: boolean; error?: string }> {
  const key = Deno.env.get('RESEND_API_KEY')
  if (!key) return { ok: false, error: 'RESEND_API_KEY not configured' }
  const from = Deno.env.get('REMINDER_EMAIL_FROM') ?? 'Auton <support@autonfrc.com>'
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject, ...emailBody(body), ...(opts.replyTo ? { reply_to: opts.replyTo } : {}) }),
    })
    if (res.ok) return { ok: true }
    await res.text().catch(() => '')
    return { ok: false, error: `Resend ${res.status}` }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Long, unambiguous date for an email, e.g. "Friday, November 20, 2026". */
export function longDate(d: Date | string): string {
  const date = typeof d === 'string' ? new Date(d.length === 10 ? `${d}T12:00:00Z` : d) : d
  return date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}
