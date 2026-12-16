// resend-webhook (owner, 2026-11-19): Resend tells us when an email bounced,
// was delayed or was delivered. For an UNCONFIRMED account only, the result is
// kept on the account (app_metadata.email_delivery, _shared/signupDelivery.ts)
// so the sign-up code screen can say "We couldn't deliver to …" instead of
// leaving the person waiting. Confirmed accounts and unknown addresses are
// ignored. Nothing is logged but the event type and counts: never an address.
//
// Auth pattern: PUBLIC (deploy WITH --no-verify-jwt). Its credential is Resend's
// Svix signature over the raw body with RESEND_WEBHOOK_SECRET (a function
// secret, the "Signing secret" of the webhook in Resend > Webhooks); anything
// unsigned, re-signed with another secret or older than 5 minutes is a 401.
// POST only. It answers with counts, never with what it found.
import { createClient } from '@supabase/supabase-js'
import { hashAddress, nextRecord, normEmail, statusForEvent, userByEmail, verifySvix, type DeliveryRecord } from '../_shared/signupDelivery.ts'

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const body = await req.text()
  if (body.length > 100_000) return json({ error: 'too large' }, 413)
  const ok = await verifySvix(Deno.env.get('RESEND_WEBHOOK_SECRET') ?? '', req.headers.get('svix-id'), req.headers.get('svix-timestamp'), req.headers.get('svix-signature'), body)
  if (!ok) return json({ error: 'Unauthorized' }, 401)

  let event: { type?: string; created_at?: string; data?: { to?: unknown } }
  try { event = JSON.parse(body) } catch { return json({ error: 'bad json' }, 400) }
  const to = Array.isArray(event.data?.to) ? event.data!.to : [event.data?.to]
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  // A spam complaint from a parent contact (owner, 2026-11-19): that contact's
  // announcement emails are turned off at once, with an audit row (ids only)
  // that the ops report counts. Complaints about anything else are ignored.
  if (event.type === 'email.complained') {
    let parents = 0
    for (const raw of to.slice(0, 50)) {
      const email = normEmail(raw)
      if (!email) continue
      // Exact, case-insensitive match only (ilike would read "_" and "%" in an
      // address as wildcards): narrow with ilike on an escaped pattern, then compare.
      const pattern = email.replace(/[\\%_]/g, (c) => '\\' + c)
      const { data: cands } = await admin.from('parent_contacts').select('id, parent_email').ilike('parent_email', pattern)
      const ids = ((cands ?? []) as { id: string; parent_email: string }[])
        .filter((c) => (c.parent_email ?? '').trim().toLowerCase() === email).map((c) => c.id)
      if (!ids.length) continue
      const { data: rows } = await admin.from('parent_contacts').update({ notify_announcements: false }).in('id', ids).select('id')
      for (const r of (rows ?? []) as { id: string }[]) {
        parents++
        await admin.from('audit_log').insert({ actor_id: null, action: 'parent_email_complaint', subject_type: 'parent_contact', subject_id: r.id, detail: {} })
      }
    }
    console.log('resend-webhook email.complained parent contacts', parents)
    return json({ ok: true })
  }

  const status = statusForEvent(event.type)
  if (!status) return json({ ignored: true })
  const at = typeof event.created_at === 'string' ? event.created_at : new Date().toISOString()
  let marked = 0
  for (const raw of to.slice(0, 50)) {
    const email = normEmail(raw)
    if (!email) continue
    const user = await userByEmail(admin, email).catch(() => null)
    if (!user || user.email_confirmed_at) continue
    const h = await hashAddress(email)
    const prev = (user.app_metadata?.email_delivery ?? null) as DeliveryRecord | null
    const rec = nextRecord(prev, status, at, h)
    if (prev && prev.status === rec.status && prev.to_hash === rec.to_hash && prev.at === rec.at) continue
    const { error } = await admin.auth.admin.updateUserById(user.id, { app_metadata: { ...user.app_metadata, email_delivery: rec } })
    if (!error) marked++
  }
  console.log('resend-webhook', event.type, 'marked', marked)
  return json({ ok: true, marked })
})
