// Weekly check-in rules (owner, 2026-12-08).
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { itemsFor, localParts, pastFirstDays, sendWeek, type CheckinFacts } from '../_shared/weeklyCheckin.ts'
import { weeklyCheckin } from '../_shared/emailTemplates.ts'

const base: CheckinFacts = {
  team_number: 4456, timezone: 'America/New_York', started_at: '2026-11-01T00:00:00Z', user_id: 'u', role: 'team_admin',
  pending_mentor_names: ['Jordan Lee'], unconfirmed_students: 2, has_safety_contact: false, has_backup_admin: false,
  last_activity: '2026-11-01T00:00:00Z',
}
const MON_9_ET = new Date('2026-12-07T14:00:00Z') // Monday 9 AM in New York

Deno.test('Monday 9 AM in the team time zone is a send hour, keyed by that Monday', () => {
  assertEquals(sendWeek(MON_9_ET, 'America/New_York'), '2026-12-07')
})
Deno.test('before 8 AM and from noon it is not', () => {
  assertEquals(sendWeek(new Date('2026-12-07T12:30:00Z'), 'America/New_York'), null) // 7:30
  assertEquals(sendWeek(new Date('2026-12-07T17:00:00Z'), 'America/New_York'), null) // 12:00
})
Deno.test('the same instant is 9 AM in New York but too early in Los Angeles', () => {
  assertEquals(sendWeek(MON_9_ET, 'America/Los_Angeles'), null)
  assertEquals(localParts(MON_9_ET, 'America/Los_Angeles').weekday, 1) // 6 AM Monday: too early
})
Deno.test('an unknown time zone falls back instead of throwing', () => {
  assertEquals(sendWeek(MON_9_ET, 'Not/AZone'), '2026-12-07')
  assertEquals(sendWeek(MON_9_ET, null), '2026-12-07')
})
Deno.test('never in the first 3 days', () => {
  assert(!pastFirstDays(MON_9_ET, '2026-12-05T14:00:00Z'))
  assert(pastFirstDays(MON_9_ET, '2026-12-04T14:00:00Z'))
  assert(!pastFirstDays(MON_9_ET, null))
})
Deno.test('the team admin gets every item that applies', () => {
  assertEquals(itemsFor(base, MON_9_ET).map((i) => i.kind), ['mentors', 'unconfirmed', 'backup_admin', 'inactive'])
})
Deno.test('no safety contact is not an item: alerts always reach the team admin', () => {
  assert(!itemsFor({ ...base, has_safety_contact: false }, MON_9_ET).some((i) => (i.kind as string) === 'safety_contact'))
})
Deno.test('a mentor gets only students waiting and a quiet team', () => {
  assertEquals(itemsFor({ ...base, role: 'mentor' }, MON_9_ET).map((i) => i.kind), ['unconfirmed', 'inactive'])
})
Deno.test('nothing to do means no items', () => {
  assertEquals(itemsFor({ ...base, pending_mentor_names: [], unconfirmed_students: 0, has_safety_contact: true,
    has_backup_admin: true, last_activity: '2026-12-01T00:00:00Z' }, MON_9_ET), [])
})
Deno.test('13 days quiet is not inactive, 14 is', () => {
  const at = (d: number) => new Date(MON_9_ET.getTime() - d * 86_400_000).toISOString()
  assert(!itemsFor({ ...base, last_activity: at(13) }, MON_9_ET).some((i) => i.kind === 'inactive'))
  assert(itemsFor({ ...base, last_activity: at(14) }, MON_9_ET).some((i) => i.kind === 'inactive'))
})
Deno.test('the email never names an unconfirmed student and says why a mentor gets it', () => {
  const spec = weeklyCheckin({ team: 4456, role: 'mentor', items: [{ kind: 'unconfirmed', count: 2 }], appUrl: 'https://app.autonfrc.com', unsubscribeUrl: 'https://app.autonfrc.com/checkin-off/x' })
  assertEquals(spec.items?.[0].title, "2 students haven't confirmed their email")
  assert(spec.footer?.some((l) => l.includes('turned on weekly check-ins')))
})
