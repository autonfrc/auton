// Extend a running meeting (owner, 2026-12-10). Meetings close by themselves
// at their end time, or 6 hours after they started with none (migration 191,
// meeting_close_time()). The team admin, mentors and student leads with
// Schedule can push the end back with +30 MIN / +1 HR while the meeting is
// open; the meetings RLS (meetings_admin_update: manage_schedule) is the
// control, the buttons only show to the same people.
import { supabase } from './supabase'
import type { Meeting } from './useMeetings'

type Timed = Pick<Meeting, 'starts_at' | 'ends_at' | 'started_at'>

/** When the meeting closes by itself (mirrors meeting_close_time(), migration 191). */
export function meetingCloseTime(m: Timed): number {
  if (m.ends_at) return new Date(m.ends_at).getTime()
  const start = Math.max(new Date(m.starts_at).getTime(), m.started_at ? new Date(m.started_at).getTime() : 0)
  return start + 6 * 3600_000
}

/** The new end time: the minutes are added to the current close time, or to
 *  now when that has already passed (the hourly close has not run yet). */
export function extendedEndsAt(m: Timed, minutes: number, now = Date.now()): string {
  return new Date(Math.max(meetingCloseTime(m), now) + minutes * 60_000).toISOString()
}

export type ExtendResult = { ok: true; endsAt: string } | { ok: false; error: string }

/** Moves the end of an OPEN meeting; refuses (changes nothing) once it closed. */
export async function extendMeeting(m: Timed & Pick<Meeting, 'id' | 'closed_at'>, minutes: number): Promise<ExtendResult> {
  if (m.closed_at) return { ok: false, error: 'This meeting has already ended.' }
  const endsAt = extendedEndsAt(m, minutes)
  const { data, error } = await supabase
    .from('meetings')
    .update({ ends_at: endsAt })
    .eq('id', m.id)
    .is('closed_at', null)
    .select('id')
  if (error) return { ok: false, error: 'Could not extend the meeting. Try again.' }
  if (!data || data.length === 0) return { ok: false, error: 'This meeting has already ended.' }
  return { ok: true, endsAt }
}
