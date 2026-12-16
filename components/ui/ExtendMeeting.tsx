// +30 MIN / +1 HR on a running meeting (owner, 2026-12-10; lib/meetingExtend.ts).
// Shown to the team admin, mentors and student leads with Schedule while the
// meeting is open; disabled once it has closed. Used on the meeting page and in
// Home's Live Meeting panel (which is itself a link, so taps stop here).
import React, { useState } from 'react'
import { Platform, Text, View } from 'react-native'
import { MonoChip } from './MonoChip'
import { CAPS_LABEL, SANS, VALUE_TEXT } from '../../lib/fonts'
import { cv } from '../../lib/cv'
import { theme } from '../../lib/theme'
import { extendMeeting, meetingCloseTime } from '../../lib/meetingExtend'
import type { Meeting } from '../../lib/useMeetings'

const IS_WEB = Platform.OS === 'web'
const MUTED = '#9A9EA3'
const FG = '#E3E5E6'

function fmtTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

export function ExtendMeeting({ meeting, onExtended }: {
  meeting: Pick<Meeting, 'id' | 'starts_at' | 'ends_at' | 'started_at' | 'closed_at'>
  /** Called with the new ends_at after a successful extend. */
  onExtended: (endsAt: string) => void
}) {
  const [busy, setBusy] = useState<30 | 60 | null>(null)
  const [error, setError] = useState('')
  const closed = !!meeting.closed_at

  async function run(minutes: 30 | 60) {
    if (busy || closed) return
    setBusy(minutes); setError('')
    const r = await extendMeeting(meeting, minutes)
    setBusy(null)
    if (r.ok) onExtended(r.endsAt)
    else setError(r.error)
  }

  const body = (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <Text style={{ ...CAPS_LABEL, color: cv('var(--muted)', MUTED) as any }}>{closed ? 'CLOSED' : 'CLOSES'}</Text>
        {!closed && (
          <Text style={{ ...VALUE_TEXT, fontSize: 13, color: cv('var(--fg)', FG) as any }}>{fmtTime(meetingCloseTime(meeting))}</Text>
        )}
        <View style={{ flex: 1, minWidth: 8 }} />
        <MonoChip label="+30 MIN" onPress={() => run(30)} disabled={closed || busy !== null} busy={busy === 30} testID="extend-30" />
        <MonoChip label="+1 HR" onPress={() => run(60)} disabled={closed || busy !== null} busy={busy === 60} testID="extend-60" />
      </View>
      {!!error && (
        <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
      )}
    </View>
  )

  if (!IS_WEB) return body
  // Home's panel navigates on click: keep taps on these buttons here.
  return React.createElement('div', { onClick: (e: any) => e.stopPropagation(), style: { display: 'contents' } }, body)
}
