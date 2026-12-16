import { Platform, Text, View } from 'react-native'
import { MONO_LABEL, SANS_MED, TAG_TEXT } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { roleLabel } from '../../lib/access'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'


const FG         = theme.colors.textHi
const BORDER_STR = theme.colors.borderHighlight
const LIVE       = theme.colors.info
const LIVE_40    = theme.colors.info + '66'
const LIVE_10    = theme.colors.info + '1A'

// A team role as a small bordered tag.
//   neutral  the roster and sub-team member lists: outlined, full-strength text.
//            A pending mentor has no role to show, so it renders nothing.
//   live     the settings member list: the live-status outline and text.
//   studentLead  a student with the "Student lead" label (migration 163) reads
//            STUDENT LEAD; ignored for every other role.
export function RoleBadge({ role, variant = 'neutral', flexShrink, studentLead }: {
  role: string
  variant?: 'neutral' | 'live'
  studentLead?: boolean
  /** neutral only: sub-team rows keep the tag from shrinking inside a flex row. */
  flexShrink?: boolean
}) {
  if (variant === 'live') {
    const label = roleLabel(role, { studentLead }) || role.toUpperCase()
    return (
      <View style={{
        borderWidth: 1,
        borderColor: cv('var(--live-40)', LIVE_40) as any,
        backgroundColor: cv('var(--live-10)', LIVE_10) as any,
        paddingHorizontal: 8, paddingVertical: 4, borderRadius: theme.radius.tag,
      }}>
        <Text style={{ ...TAG_TEXT, color: cv('var(--live)', LIVE) as any }}>
          {label}
        </Text>
      </View>
    )
  }

  if (role === 'pending_mentor') return null
  return (
    <View style={{
      borderWidth: 1,
      borderColor: cv('var(--border-str)', BORDER_STR) as any,
      backgroundColor: 'transparent',
      paddingHorizontal: 6, paddingVertical: 3, borderRadius: theme.radius.tag,
      ...(flexShrink ? { flexShrink: 0 } : null),
    }}>
      <Text style={{
        ...TAG_TEXT, color: cv('var(--fg)', FG) as any,
      }}>
        {roleLabel(role, { studentLead })}
      </Text>
    </View>
  )
}
