import { Text, View, ViewStyle } from 'react-native'
import { theme } from '../../lib/theme'
import { useThemeColors } from '../../lib/ThemeContext'
import { Sparkline } from './Icons'

const ID   = theme.fonts.identity  // Monaspace Neon Bold — big number
const MONO = theme.fonts.mono      // Monaspace Krypton — tracked label
const SANS = theme.fonts.sans      // Mona Sans Regular — delta text

type Props = {
  label: string
  value: string
  delta?: string
  sparkline?: number[]
  style?: ViewStyle
  last?: boolean
}

export function ReadoutCell({ label, value, delta, sparkline, style, last }: Props) {
  const colors = useThemeColors()

  return (
    <View style={[
      {
        flex: 1,
        paddingVertical: 14,
        paddingHorizontal: 14,
        flexDirection: 'row',
        alignItems: 'center',
        borderRightWidth: last ? 0 : 1,
        borderRightColor: colors.border,
      },
      style,
    ]}>
      {/* Text group */}
      <View style={{ flex: 1 }}>
        <Text style={{
          // C5/C15: the Krypton readout label Home uses, at --muted (textLow
          // was 2.7:1 on the panel).
          fontFamily: MONO,
          fontSize: 11,
          fontWeight: '500',
          letterSpacing: 0.5,
          color: colors.textMid,
          textTransform: 'uppercase',
          marginBottom: 4,
        }}>
          {label}
        </Text>
        <Text style={{
          fontFamily: ID,             // big number → Monaspace Neon Bold
          fontSize: 32,
          fontWeight: '700',
          color: colors.textHi,
          lineHeight: 36,
          letterSpacing: -0.5,
        }}>
          {value}
        </Text>
        {!!delta && (
          <Text style={{
            fontFamily: SANS,
            fontSize: 11,
            color: colors.info,
            marginTop: 3,
          }}>
            {delta}
          </Text>
        )}
      </View>
      {/* Sparkline */}
      {sparkline && sparkline.length >= 2 && (
        <View style={{ marginLeft: 8, opacity: 0.85 }}>
          <Sparkline data={sparkline} color={colors.info} width={80} height={32} />
        </View>
      )}
    </View>
  )
}
