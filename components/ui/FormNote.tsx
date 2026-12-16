import React from 'react'
import { Platform, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { MONO_LABEL, SANS } from '../../lib/fonts'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

/** A quiet information note above a form (owner, 2026-11-19): the scouting
 *  forms' "sample fields" notes. Neutral, never a warning colour. */
export function FormNote({ title, children, testID }: { title: string; children: string; testID?: string }) {
  return (
    <View testID={testID} style={{
      flexDirection: 'row', gap: 12, alignItems: 'flex-start', padding: 14,
      borderWidth: 1, borderRadius: theme.radius.panel,
      borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any,
      backgroundColor: cv('var(--panel-raised)', theme.colors.surfaceAlt) as any,
    }}>
      <View style={{
        width: 20, height: 20, borderRadius: theme.radius.tag, borderWidth: 1, marginTop: 1, flexShrink: 0,
        alignItems: 'center', justifyContent: 'center', borderColor: cv('var(--muted)', theme.colors.textMid) as any,
      }}>
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', color: cv('var(--muted)', theme.colors.textMid) as any }}>I</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', theme.colors.textHi) as any, marginBottom: 2 }}>{title}</Text>
        <Text style={{ fontFamily: SANS, fontSize: 14, lineHeight: 21, color: cv('var(--fg)', theme.colors.textHi) as any }}>{children}</Text>
      </View>
    </View>
  )
}

export const MATCH_FORM_NOTE = "These match fields are a sample for demonstration and may not reflect any season's game accurately. A form for the 2027 game arrives after Kickoff; mentors can also build the team's own under Competition › Match Form."
export const PIT_FORM_NOTE = "These are sample fields, not metrics for any specific season. Edit them for your season's game after Kickoff."
