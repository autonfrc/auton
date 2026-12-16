// Shown on every screen to members of an orphaned team (migration 156): the
// team has no adult left, so it is read-only (the database refuses changes)
// until an authorized adult reclaims it, and its data is deleted 30 days after
// it was orphaned if nobody does. Mounted next to SafetyBanner in BottomNav's
// content wrapper; renders nothing for an active team.
import { Platform, Text, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { SANS } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { useTeam } from '../../lib/useTeam'
import { SupportText } from './ExternalLink'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

export const ORPHAN_WIPE_DAYS = 30

export function ReadOnlyTeamBanner() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentMembership } = useTeam()
  const team = currentMembership?.teams
  if (!team || team.status !== 'orphaned') return null
  const since = team.orphaned_at ? Date.parse(team.orphaned_at) : NaN
  const deleteOn = Number.isNaN(since)
    ? null
    : new Date(since + ORPHAN_WIPE_DAYS * 86_400_000).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
  return (
    <View
      testID="read-only-team-banner"
      accessibilityRole="alert"
      style={{
        gap: 4, marginTop: width < 768 ? 12 : 0, marginBottom: width < 768 ? 4 : 16,
        paddingVertical: 10, paddingHorizontal: 14, borderWidth: 1, borderRadius: theme.radius.panel,
        borderColor: cv('var(--warn)', theme.colors.warn) as any,
        backgroundColor: cv('var(--warn-10)', 'rgba(232,146,10,0.10)') as any,
      }}
    >
      <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', theme.colors.textHi) as any }}>
        Team {team.team_number} has no adult, so it is read-only.
      </Text>
      <SupportText style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', theme.colors.textMid) as any }}>
        {`You can still see everything and leave the team, but nothing can be posted or changed. An authorized adult from your school can reclaim the team${deleteOn ? ` before ${deleteOn}` : ''}; otherwise all of its data is deleted then. Questions: support@autonfrc.com.`}
      </SupportText>
    </View>
  )
}
