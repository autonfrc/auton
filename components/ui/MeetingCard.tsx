import { Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native'
import { theme } from '../../lib/theme'
import { useThemeColors } from '../../lib/ThemeContext'
import { StatusDot } from './StatusDot'

export type MeetingCardStatus = 'open' | 'upcoming' | 'closed'

interface MeetingCardProps {
  title: string
  startsAt: string
  status: MeetingCardStatus
  onPress?: () => void
  style?: StyleProp<ViewStyle>
  rightSlot?: React.ReactNode
}

export function MeetingCard({ title, startsAt, status, onPress, style, rightSlot }: MeetingCardProps) {
  const colors = useThemeColors()

  const STATUS_CONFIG = {
    open:     { dot: 'live'    as const, label: 'OPEN',     labelColor: colors.info,    borderColor: colors.info    },
    upcoming: { dot: 'pending' as const, label: 'UPCOMING', labelColor: colors.textMid, borderColor: colors.border  },
    closed:   { dot: 'idle'    as const, label: 'CLOSED',   labelColor: colors.textMid, borderColor: colors.border  },
  }

  const cfg = STATUS_CONFIG[status]

  const formattedTime = new Date(startsAt).toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: colors.surface, borderColor: cfg.borderColor, borderTopColor: colors.borderHighlight },
        status === 'open' && { backgroundColor: colors.enabledDim },
        pressed && onPress && styles.pressed,
        style,
      ]}
    >
      <View style={styles.row}>
        <View style={styles.left}>
          <View style={styles.statusRow}>
            <StatusDot status={cfg.dot} />
            <Text style={[styles.statusLabel, { color: cfg.labelColor }]}>{cfg.label}</Text>
          </View>
          <Text style={[styles.title, { color: colors.textHi }]} numberOfLines={1}>{title}</Text>
          <Text style={[styles.time, { color: colors.textMid }]}>{formattedTime}</Text>
        </View>
        {rightSlot && <View style={styles.right}>{rightSlot}</View>}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  card: {
    borderRadius: theme.radius.panel,
    borderWidth: 1,
    borderTopWidth: 1,
    padding: theme.space.s16,
  },
  pressed: { opacity: 0.8 },
  row: { flexDirection: 'row', alignItems: 'center' },
  left: { flex: 1 },
  right: { marginLeft: theme.space.s12 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: theme.space.s8, marginBottom: theme.space.s4 },
  statusLabel: {
    fontFamily: theme.fonts.sansMedium,
    fontSize: 11,
    fontWeight: '500',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  title: { ...theme.type.bodyBold, marginBottom: 2 },
  time: { ...theme.type.caption },
})
