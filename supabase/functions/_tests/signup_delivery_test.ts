// Sign-up code delivery (owner, 2026-11-19): webhook signature, status mapping.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { hashAddress, nextRecord, normEmail, statusFor, statusForEvent, verifySvix } from '../_shared/signupDelivery.ts'

const SECRET_BYTES = new TextEncoder().encode('test-secret-0123456789')
const SECRET = 'whsec_' + btoa(String.fromCharCode(...SECRET_BYTES))

async function sign(id: string, ts: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', SECRET_BYTES, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`)))
  return 'v1,' + btoa(String.fromCharCode(...mac))
}

Deno.test('a correctly signed, fresh webhook is accepted', async () => {
  const now = 1_800_000_000
  const body = '{"type":"email.bounced"}'
  assert(await verifySvix(SECRET, 'msg_1', String(now), await sign('msg_1', String(now), body), body, now))
})

Deno.test('a changed body, a wrong secret, an old timestamp or no headers are refused', async () => {
  const now = 1_800_000_000
  const body = '{"type":"email.bounced"}'
  const sig = await sign('msg_1', String(now), body)
  assert(!(await verifySvix(SECRET, 'msg_1', String(now), sig, body + ' ', now)))
  assert(!(await verifySvix('whsec_' + btoa('other'), 'msg_1', String(now), sig, body, now)))
  assert(!(await verifySvix(SECRET, 'msg_1', String(now - 600), await sign('msg_1', String(now - 600), body), body, now)))
  assert(!(await verifySvix(SECRET, null, String(now), sig, body, now)))
  assert(!(await verifySvix('', 'msg_1', String(now), sig, body, now)))
})

Deno.test('only bounce, delay and delivery events set a status', () => {
  assertEquals(statusForEvent('email.bounced'), 'bounced')
  assertEquals(statusForEvent('email.delivery_delayed'), 'delayed')
  assertEquals(statusForEvent('email.delivered'), 'delivered')
  assertEquals(statusForEvent('email.opened'), null)
  assertEquals(statusForEvent(undefined), null)
})

Deno.test('a status for an old address never shows against a corrected one', async () => {
  const old = await hashAddress('typo@exmaple.com')
  const fixed = await hashAddress('right@example.com')
  const rec = { status: 'bounced' as const, at: '2026-11-19T00:00:00Z', to_hash: old }
  assertEquals(statusFor(rec, old), 'bounced')
  assertEquals(statusFor(rec, fixed), 'sent')
  assertEquals(statusFor(null, fixed), 'sent')
})

Deno.test('a late "delayed" never hides a bounce or a delivery', async () => {
  const h = await hashAddress('a@school.org')
  const bounced = nextRecord(null, 'bounced', 't1', h)
  assertEquals(nextRecord(bounced, 'delayed', 't2', h).status, 'bounced')
  const delayed = nextRecord(null, 'delayed', 't1', h)
  assertEquals(nextRecord(delayed, 'delivered', 't2', h).status, 'delivered')
})

Deno.test('addresses are normalised and validated before any lookup', () => {
  assertEquals(normEmail('  Kid@School.ORG '), 'kid@school.org')
  assertEquals(normEmail('not an email'), null)
  assertEquals(normEmail(42), null)
  assertEquals(normEmail('a@b'), null)
})

import { isStaleUnconfirmed } from '../_shared/claimReview.ts'
Deno.test('a claim expires only when its claimer never confirmed in 7 days', () => {
  const now = Date.parse('2026-11-26T20:00:00Z')
  assert(isStaleUnconfirmed(null, '2026-11-18T19:15:29Z', now))
  assert(!isStaleUnconfirmed(null, '2026-11-20T19:15:29Z', now))
  assert(!isStaleUnconfirmed('2026-11-18T19:20:00Z', '2026-11-18T19:15:29Z', now))
})

Deno.test('failed counts as a bounce; suppressed has its own status; others are ignored', () => {
  assertEquals(statusForEvent('email.failed'), 'bounced')
  assertEquals(statusForEvent('email.suppressed'), 'suppressed')
  assertEquals(statusForEvent('email.complained'), null)
  assertEquals(statusForEvent('email.clicked'), null)
})
