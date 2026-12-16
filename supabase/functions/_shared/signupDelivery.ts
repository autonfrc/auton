// Sign-up code delivery (owner, 2026-11-19): what Resend told us about the code
// email for an UNCONFIRMED account, kept in that account's app_metadata as
// `email_delivery` ({ status, at, to_hash }). Written only by resend-webhook,
// read and cleared by signup-email. Never holds an address: `to_hash` is a
// SHA-256 of the address it applies to, so a status for an old address never
// shows against a corrected one.

export type DeliveryStatus = 'sent' | 'delivered' | 'delayed' | 'bounced' | 'suppressed'
export type DeliveryRecord = { status: DeliveryStatus; at: string; to_hash: string }

export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/

export function normEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const e = v.trim().toLowerCase()
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null
}

export async function hashAddress(email: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email.trim().toLowerCase()))
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** The Resend webhook event types we act on, and the status each one sets. */
export function statusForEvent(type: unknown): DeliveryStatus | null {
  switch (type) {
    case 'email.bounced': return 'bounced'
    // Treated like a bounce (owner, 2026-11-19): the address cannot get the code.
    case 'email.failed': return 'bounced'
    // A send to an address Resend already saw bounce was blocked.
    case 'email.suppressed': return 'suppressed'
    case 'email.delivery_delayed': return 'delayed'
    case 'email.delivered': return 'delivered'
    default: return null
  }
}

/** A later event never moves "bounced" or "delivered" back to "delayed". */
export function nextRecord(prev: DeliveryRecord | null | undefined, status: DeliveryStatus, at: string, toHash: string): DeliveryRecord {
  if (prev && prev.to_hash === toHash && prev.status !== 'delayed' && status === 'delayed') return prev
  return { status, at, to_hash: toHash }
}

/** What the code screen is told for the address it is showing. */
export function statusFor(rec: DeliveryRecord | null | undefined, addressHash: string): DeliveryStatus {
  if (!rec || rec.to_hash !== addressHash) return 'sent'
  return rec.status
}

// Svix (Resend webhooks): signature = base64(HMAC-SHA256(secret, `${id}.${timestamp}.${body}`)),
// secret "whsec_<base64>", header "v1,<sig> v1,<sig2>"; reject timestamps over 5 minutes off.
export async function verifySvix(secret: string, id: string | null, ts: string | null, sigHeader: string | null, body: string, nowSec = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!secret || !id || !ts || !sigHeader) return false
  const t = Number(ts)
  if (!Number.isFinite(t) || Math.abs(nowSec - t) > 300) return false
  const raw = secret.startsWith('whsec_') ? secret.slice(6) : secret
  let keyBytes: Uint8Array
  try { keyBytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)) } catch { return false }
  const key = await crypto.subtle.importKey('raw', keyBytes as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`)))
  const expected = btoa(String.fromCharCode(...mac))
  return sigHeader.split(' ').some((part) => {
    const [ver, sig] = part.split(',')
    if (ver !== 'v1' || !sig || sig.length !== expected.length) return false
    let diff = 0
    for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i)
    return diff === 0
  })
}

// deno-lint-ignore no-explicit-any
type Admin = any
/** The account with this exact address (any confirmation state), or null. Scans
 *  the user list a page at a time: fine at AUTON's size (hundreds of accounts). */
export async function userByEmail(admin: Admin, email: string): Promise<{ id: string; email_confirmed_at: string | null; app_metadata: Record<string, unknown>; created_at: string } | null> {
  const target = email.trim().toLowerCase()
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw new Error('user lookup failed')
    const users = data?.users ?? []
    const hit = users.find((u: { email?: string }) => (u.email ?? '').toLowerCase() === target)
    if (hit) return hit
    if (users.length < 1000) return null
  }
  return null
}
