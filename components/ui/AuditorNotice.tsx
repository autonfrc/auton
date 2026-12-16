// "This team's chat can be reviewed by N auditors." (owner, 2026-12-11;
// migration 193). Shown on the Chat list and above a channel's message box
// while the team has at least one auditor; renders nothing otherwise, or while
// the count is unknown. The count comes from team_auditor_count(), which
// answers members and the team's auditors only, as a number.
import React, { useCallback, useState } from 'react'
import { Text } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { auditorNotice, teamAuditorCount } from '../../lib/auditors'
import { SANS } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

export function AuditorNotice({ teamNumber, style }: { teamNumber: number | null | undefined; style?: object }) {
  const [count, setCount] = useState<number | null>(null)
  useFocusEffect(useCallback(() => {
    let live = true
    if (!teamNumber) { setCount(null); return }
    teamAuditorCount(teamNumber).then((n) => { if (live) setCount(n) })
    return () => { live = false }
  }, [teamNumber]))
  const text = auditorNotice(count)
  if (!text) return null
  return (
    <Text
      testID="auditor-notice"
      style={[{ fontFamily: SANS, fontSize: 12, lineHeight: 16, color: cv('var(--muted)', theme.colors.textMid) as any }, style]}
    >
      {text}
    </Text>
  )
}
