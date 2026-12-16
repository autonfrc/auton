import React from 'react'
import { Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'
import { SANS } from '../../lib/fonts'
import { SCOUT_NOTES_HELPER } from './ScoutingField'

// The scouting notes notice, ONCE per page or form step (owner, 2026-12-08;
// it used to repeat under every free-text field). Free-text scouting notes go
// verbatim into the prompt generate-ai-summary sends to Anthropic, so a page
// with a notes field shows this line once, above its fields.
export function AiNotesNotice({ style }: { style?: object }) {
  return (
    <View testID="ai-notes-notice" accessibilityRole="text" style={[{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }, style]}>
      <View style={{ width: 16, height: 16, marginTop: 1, borderRadius: theme.radius.full, borderWidth: 1, borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontFamily: SANS, fontSize: 10, lineHeight: 12, fontWeight: '700', color: cv('var(--muted)', theme.colors.textMid) as any }}>i</Text>
      </View>
      <Text style={{ flex: 1, fontFamily: SANS, fontSize: 13, lineHeight: 18, color: cv('var(--muted)', theme.colors.textMid) as any }}>{SCOUT_NOTES_HELPER}</Text>
    </View>
  )
}
