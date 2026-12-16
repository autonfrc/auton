// Feature controls (migration 202): the Edge Functions' view of the switches
// matches the database (team_module_on_raw, channel_feature). Run: npm run test:functions
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { channelFeature, featureOffIn, isModuleOff } from '../_shared/access.ts'

Deno.test('a key is off with its section', () => {
  assert(featureOffIn(['chat'], 'chat.polls'))
  assert(featureOffIn(['chat.polls'], 'chat.polls'))
  assert(!featureOffIn(['chat.polls'], 'chat.mentors'))
  assert(!featureOffIn(['scouting'], 'parents.emails'))
  assert(featureOffIn(['parents'], 'parents.emails'))
  assert(!featureOffIn([], 'hours'))
})

Deno.test('channel types map like public.channel_feature', () => {
  assertEquals(channelFeature('announcements'), 'chat.announcements')
  assertEquals(channelFeature('mentors'), 'chat.mentors')
  assertEquals(channelFeature('team'), 'chat.team_leads')
  assertEquals(channelFeature('leads'), 'chat.team_leads')
  assertEquals(channelFeature('standard'), 'chat.channels')
  assertEquals(channelFeature(undefined), 'chat.channels')
})

// A stand-in for the service-role client: one row, or an error.
function fakeAdmin(result: { data: unknown; error: unknown }) {
  const q = { select: () => q, eq: () => q, maybeSingle: () => Promise.resolve(result) }
  return { from: () => q } as unknown as Parameters<typeof isModuleOff>[0]
}

Deno.test('isModuleOff: any one listed key off counts', async () => {
  const admin = fakeAdmin({ data: { off: ['chat.announcement_emails'] }, error: null })
  assert(await isModuleOff(admin, 1, 'parents.emails', 'chat.announcement_emails'))
  assert(!(await isModuleOff(admin, 1, 'parents.emails')))
})

Deno.test('isModuleOff: no row means everything is on', async () => {
  assert(!(await isModuleOff(fakeAdmin({ data: null, error: null }), 1, 'chat.polls')))
})

Deno.test('isModuleOff: a database error counts as off (fails closed)', async () => {
  assert(await isModuleOff(fakeAdmin({ data: null, error: { code: '57014', message: 'timeout' } }), 1, 'hours'))
})

Deno.test('notifications.students has no section of its own to turn it off', () => {
  assert(featureOffIn(['notifications.students'], 'notifications.students'))
  assert(!featureOffIn(['chat', 'scouting', 'parents'], 'notifications.students'))
})
