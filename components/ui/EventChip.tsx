// The page's event, at the top of the content (owner, 2026-12-08: event names
// left the page headers). "San Francisco Regional ▾"; tapping it opens the
// event search in place.
import React, { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'
import { SANS } from '../../lib/fonts'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { ScoutingEventPicker } from './ScoutingEventPicker'
import type { TBAEvent } from '../../lib/useActiveEvent'

export function EventChip({ teamNumber, name, onChange }: { teamNumber: number | null; name: string; onChange: (event: TBAEvent) => void }) {
  const [open, setOpen] = useState(false)
  if (open) {
    return (
      <View style={{ marginBottom: theme.space.s12, maxWidth: 520 }}>
        <ScoutingEventPicker teamNumber={teamNumber} value={null} label="EVENT" startOpen
          onChange={(e) => { setOpen(false); onChange(e) }} onCancel={() => setOpen(false)} />
      </View>
    )
  }
  return (
    <Pressable testID="event-chip" accessibilityRole="button" accessibilityLabel={`Event: ${name}. Change`} onPress={() => setOpen(true)}
      style={{ alignSelf: 'flex-start', maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32, paddingHorizontal: 12, marginBottom: theme.space.s12,
        borderWidth: 1, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control }}>
      <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: SANS, fontSize: 13, fontWeight: '600', color: cv('var(--fg)', theme.colors.textHi) as any }}>{name}</Text>
      <Text style={{ fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', theme.colors.textMid) as any }}>▾</Text>
    </Pressable>
  )
}
