import { ChipRsvp as Chip } from './Chip'
import { MONO_LABEL } from '../../lib/fonts'
import React, { useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { supabase } from '../../lib/supabase'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

// Shared by the schedule list and the meeting detail page. Deliberately
// presentational + two exported helpers rather than a self-fetching widget:
// the schedule renders many meetings at once, and a component that loaded its
// own response would fire one query per row. Both call sites fetch the
// viewer's rsvps in a single query and pass `response` down.
const IS_WEB = Platform.OS === 'web'

const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const SURFACE_ALT = '#262E37'

export type RsvpResponse = 'yes' | 'no'

/**
 * RSVP is open while the meeting is enabled for it and has not closed.
 * rsvp_closes_at is the explicit deadline when set; with no UI writing it, the
 * fallback is the meeting's own start — an RSVP after kickoff is meaningless,
 * and attendance is tracked by clock-in from that point on.
 */
export function isRsvpOpen(m: {
  rsvp_enabled?: boolean | null
  rsvp_closes_at?: string | null
  starts_at: string
  closed_at?: string | null
}): boolean {
  if (m.rsvp_enabled === false) return false
  if (m.closed_at) return false
  const deadline = m.rsvp_closes_at ?? m.starts_at
  return new Date(deadline).getTime() > Date.now()
}

/**
 * Upsert on the (meeting_id, user_id) primary key from migration 084, so
 * changing a response overwrites rather than erroring on a duplicate. Returns
 * an error message or null.
 *
 * There is no un-RSVP: the locked behaviour is that a response can be changed
 * but not withdrawn, so callers pass a concrete 'yes' | 'no' and tapping the
 * already-active chip is a no-op at the call site.
 */
export async function upsertRsvp(
  meetingId: string,
  teamNumber: number,
  userId: string,
  response: RsvpResponse,
): Promise<string | null> {
  const { error } = await supabase
    .from('meeting_rsvps')
    .upsert(
      { meeting_id: meetingId, user_id: userId, team_number: teamNumber, response, updated_at: new Date().toISOString() },
      { onConflict: 'meeting_id,user_id' },
    )
  return error ? error.message : null
}


export function RsvpChips({ response, onRespond, disabled }: {
  response: RsvpResponse | null
  onRespond: (r: RsvpResponse) => void
  disabled?: boolean
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
      <Chip
        label="✓ GOING"
        active={response === 'yes'}
        disabled={disabled}
        // Tapping the already-active chip does nothing — responses change,
        // they are never withdrawn.
        onPress={() => { if (response !== 'yes') onRespond('yes') }}
      />
      <Chip
        label="✗ CAN'T GO"
        active={response === 'no'}
        disabled={disabled}
        onPress={() => { if (response !== 'no') onRespond('no') }}
      />
    </View>
  )
}
