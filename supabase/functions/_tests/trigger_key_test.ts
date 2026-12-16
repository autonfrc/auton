// DB_TRIGGER_KEY (migration 178): the key the database triggers send opens
// exactly two calls. Run: npm run test:functions
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { adminCaller, triggerCallAllowed } from '../_shared/triggerKey.ts'

const SYNC = 'a'.repeat(64)
const TRIG = 'b'.repeat(64)
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'

Deno.test('adminCaller tells the two keys apart', () => {
  assertEquals(adminCaller(`Bearer ${SYNC}`, SYNC, TRIG), 'admin')
  assertEquals(adminCaller(`Bearer ${TRIG}`, SYNC, TRIG), 'trigger')
  assertEquals(adminCaller(` Bearer ${TRIG} `, SYNC, TRIG), 'trigger')
})

Deno.test('adminCaller refuses wrong, empty and unset keys', () => {
  assertEquals(adminCaller(`Bearer ${'c'.repeat(64)}`, SYNC, TRIG), null)
  assertEquals(adminCaller(null, SYNC, TRIG), null)
  assertEquals(adminCaller('Bearer ', SYNC, TRIG), null)
  assertEquals(adminCaller('Bearer ', '', ''), null)
  assertEquals(adminCaller('Bearer ', undefined, undefined), null)
  assertEquals(adminCaller(`Bearer ${TRIG}`, SYNC, undefined), null)
  assertEquals(adminCaller(TRIG, SYNC, TRIG), null)
})

Deno.test('a trigger key equal to the admin key is never the narrow key', () => {
  assertEquals(adminCaller(`Bearer ${SYNC}`, SYNC, SYNC), 'admin')
  assertEquals(adminCaller(`Bearer ${TRIG}`, undefined, TRIG), 'trigger')
})

Deno.test('safety-alerts: the trigger may only ask for named flags', () => {
  assert(triggerCallAllowed('safety-alerts', { mode: 'alerts', flag_ids: [ID] }))
  assert(!triggerCallAllowed('safety-alerts', { mode: 'daily', flag_ids: [ID] }))
  assert(!triggerCallAllowed('safety-alerts', { mode: 'alerts' }))
  assert(!triggerCallAllowed('safety-alerts', { mode: 'alerts', flag_ids: [] }))
  assert(!triggerCallAllowed('safety-alerts', { mode: 'alerts', flag_ids: ['x'] }))
  assert(!triggerCallAllowed('safety-alerts', { mode: 'alerts', flag_ids: Array(51).fill(ID) }))
  assert(!triggerCallAllowed('safety-alerts', { mode: 'alerts', flag_ids: [ID], extra: 1 }))
  assert(!triggerCallAllowed('safety-alerts', {}))
  assert(!triggerCallAllowed('safety-alerts', null))
  assert(!triggerCallAllowed('safety-alerts', [ID]))
})

Deno.test('account-lifecycle: the trigger may only send one new claim review', () => {
  assert(triggerCallAllowed('account-lifecycle', { mode: 'claim_new', user_id: ID }))
  assert(!triggerCallAllowed('account-lifecycle', { mode: 'claim_new' }))
  assert(!triggerCallAllowed('account-lifecycle', { mode: 'claim_new', user_id: 'nope' }))
  assert(!triggerCallAllowed('account-lifecycle', { mode: 'claim_reviews' }))
  assert(!triggerCallAllowed('account-lifecycle', {}))
  assert(!triggerCallAllowed('account-lifecycle', { user_id: ID }))
  assert(!triggerCallAllowed('account-lifecycle', { mode: 'claim_new', user_id: ID, extra: true }))
  assert(!triggerCallAllowed('safety-alerts', { mode: 'claim_new', user_id: ID }))
})
