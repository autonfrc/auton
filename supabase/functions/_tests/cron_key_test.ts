// CRON_KEY (migration 201): which scheduled calls it may make.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { cronCallAllowed, isCronKey, scheduledCaller } from '../_shared/cronKey.ts'

Deno.test('the scheduled bodies are allowed', () => {
  assert(cronCallAllowed('weekly-checkin', {}))
  assert(cronCallAllowed('safety-alerts', { mode: 'alerts' }))
  assert(cronCallAllowed('safety-alerts', { mode: 'daily' }))
  assert(cronCallAllowed('account-lifecycle', {}))
  assert(cronCallAllowed('account-lifecycle', { mode: 'claim_new' }))
  assert(cronCallAllowed('team-overview-batch', { mode: 'submit_if_due' }))
})
Deno.test('anything else is refused', () => {
  assert(!cronCallAllowed('weekly-checkin', { mode: 'preview' }))
  assert(!cronCallAllowed('team-overview-batch', { mode: 'submit' }))
  assert(!cronCallAllowed('team-overview-batch', { mode: 'spot_check' }))
  assert(!cronCallAllowed('team-overview-batch', {}))
  assert(!cronCallAllowed('account-lifecycle', { mode: 'claim_new', user_id: '00000000-0000-4000-8000-000000000000' }))
  assert(!cronCallAllowed('account-lifecycle', { mode: 'claim_reviews' }))
  assert(!cronCallAllowed('stats-refresh', {}))
  assert(!cronCallAllowed('safety-alerts', { mode: 'alerts', flag_ids: [] }))
  assert(!cronCallAllowed('purge-old-data', null))
  assert(!cronCallAllowed('purge-old-data', []))
  assert(!cronCallAllowed('purge-old-data', { mode: 1 }))
})
Deno.test('the key must be set and differ from the other keys', () => {
  assert(isCronKey('Bearer c', 'c', 's', 't'))
  assert(!isCronKey('Bearer c', '', 's', 't'))
  assert(!isCronKey('Bearer ', '', 's', 't'))
  assert(!isCronKey('Bearer s', 's', 's', 't'))
  assert(!isCronKey('Bearer t', 't', 's', 't'))
  assert(!isCronKey('Bearer x', 'c', 's', 't'))
  assert(!isCronKey(null, 'c', 's', 't'))
})
Deno.test('scheduledCaller: admin key, cron key with an allowed body, else nothing', async () => {
  Deno.env.set('SYNC_ADMIN_KEY', 'sync-1'); Deno.env.set('CRON_KEY', 'cron-1'); Deno.env.set('DB_TRIGGER_KEY', 'trig-1')
  const req = (key: string, body?: string) => new Request('https://x.invalid/', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body })
  assertEquals(await scheduledCaller(req('sync-1', '{"mode":"anything"}'), 'stats-refresh'), 'admin')
  assertEquals(await scheduledCaller(req('cron-1', '{"mode":"events"}'), 'stats-refresh'), 'cron')
  assertEquals(await scheduledCaller(req('cron-1'), 'weekly-checkin'), 'cron')
  assertEquals(await scheduledCaller(req('cron-1', '{"mode":"preview"}'), 'weekly-checkin'), null)
  assertEquals(await scheduledCaller(req('cron-1', 'not json'), 'weekly-checkin'), null)
  assertEquals(await scheduledCaller(req('trig-1'), 'weekly-checkin'), null)
  const r = req('cron-1', '{"mode":"daily"}')
  assertEquals(await scheduledCaller(r, 'stats-refresh'), 'cron')
  assertEquals((await r.json()).mode, 'daily')  // the function can still read the body
})
