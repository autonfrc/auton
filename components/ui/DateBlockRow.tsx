import { MONO_LABEL } from '../../lib/fonts'
import { Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { useThemeColors } from '../../lib/ThemeContext'

const ID   = theme.fonts.identity   // Monaspace Neon Bold — day number
const SANS = theme.fonts.sans       // Mona Sans Regular — time range
const MONO = theme.fonts.mono       // Monaspace Krypton — day abbrev, type label

type Props = {
  startsAt: string      // ISO timestamp
  endsAt?: string | null
  title: string
  meetingType?: string
  first?: boolean
}

const SHORT_DAYS   = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const SHORT_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

function inferType(title: string): string {
  const t = title.toLowerCase()
  if (t.includes('build'))                         return 'BUILD'
  if (t.includes('review'))                        return 'REVIEW'
  if (t.includes('strategy') || t.includes('strategic')) return 'STRAT'
  if (t.includes('scout'))                         return 'SCOUT'
  if (t.includes('test') || t.includes('drive'))   return 'TEST'
  if (t.includes('design'))                        return 'DESIGN'
  if (t.includes('mentor'))                        return 'MENTOR'
  return 'SCHED'
}

function fmtTime(iso: string): string {
  const d = new Date(iso)
  const h = d.getHours(); const m = d.getMinutes()
  const ampm = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 || 12
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`
}

export function DateBlockRow({ startsAt, endsAt, title, meetingType, first }: Props) {
  const colors = useThemeColors()
  const date      = new Date(startsAt)
  const dayOfWeek = SHORT_DAYS[date.getDay()]
  const dayNum    = date.getDate()
  const month     = SHORT_MONTHS[date.getMonth()]
  const typeLabel = meetingType ?? inferType(title)
  const timeStr   = fmtTime(startsAt) + (endsAt ? ` — ${fmtTime(endsAt)}` : '')

  return (
    <View style={{
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderTopWidth: first ? 0 : 1,
      borderTopColor: colors.panelLine,
    }}>
      {/* Date block — recessed (bg color, same as page canvas) */}
      <View style={{
        width: 40,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: colors.border,
        borderTopColor: colors.borderHighlight,
        borderRadius: theme.radius.control,
        paddingVertical: 5,
        backgroundColor: colors.bg,    // recessed = same dark as page bg
        flexShrink: 0,
      }}>
        <Text style={{
          fontFamily: MONO_LABEL,
          fontSize: 11,
          fontWeight: '500',
          letterSpacing: 0.5,
          color: colors.textMid,
          textTransform: 'uppercase',
        }}>
          {dayOfWeek}
        </Text>
        <Text style={{
          fontFamily: ID,              // Monaspace Neon Bold for the day number
          fontSize: 20,
          fontWeight: '700',
          color: colors.textHi,
          lineHeight: 24,
        }}>
          {dayNum}
        </Text>
      </View>

      {/* Meeting info */}
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 2 }}>
          <Text style={{
            fontFamily: MONO_LABEL,
            fontSize: 11,
            fontWeight: '500',
            letterSpacing: 0.4,
            color: colors.textMid,
            textTransform: 'uppercase',
          }}>
            {typeLabel}
          </Text>
          <Text style={{ fontFamily: SANS, fontSize: 11, color: colors.textLow }}>·</Text>
          <Text style={{
            fontFamily: MONO_LABEL,
            fontSize: 11,
            fontWeight: '500',
            letterSpacing: 0.4,
            color: colors.textMid,
            textTransform: 'uppercase',
          }}>
            {month} {String(dayNum).padStart(2, '0')}
          </Text>
        </View>
        <Text style={{
          fontFamily: SANS,
          fontWeight: '500',
          fontSize: 14,
          color: colors.textHi,
          lineHeight: 18,
        }} numberOfLines={1}>
          {title}
        </Text>
        <Text style={{
          fontFamily: SANS,
          fontSize: 12,
          color: colors.textMid,
          marginTop: 2,
        }}>
          {timeStr}
        </Text>
      </View>

      {/* Arrow */}
      <Text style={{ fontFamily: SANS, fontSize: 16, color: colors.border, flexShrink: 0 }}>›</Text>
    </View>
  )
}
