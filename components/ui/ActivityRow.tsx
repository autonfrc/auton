import { MONO_LABEL } from '../../lib/fonts'
import React from 'react'
import { Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { useThemeColors } from '../../lib/ThemeContext'
import { StatusLED } from './StatusLED'
import {
  MegaphoneIcon, LightbulbIcon, UploadIcon, BookOpenIcon, ChatIcon,
} from './Icons'

const SANS = theme.fonts.sans        // Mona Sans Regular — titles, author
const MONO = theme.fonts.mono        // Monaspace Krypton — type label, timestamp

export type ActivityType = 'announce' | 'idea' | 'upload' | 'buildlog' | 'chat'

type Props = {
  type: ActivityType
  title: string
  author: string
  timeLabel: string   // "HH:MM" elapsed
  first?: boolean
}

// All chips monochrome — icon+label carries the type; color reserved for live/status (info) only
const TYPE_LABELS: Record<ActivityType, string> = {
  announce: 'ANNOUNCE',
  idea:     'IDEA',
  upload:   'UPLOAD',
  buildlog: 'BUILD LOG',
  chat:     'CHAT',
}

function TypeIcon({ type, color, size = 13 }: { type: ActivityType; color: string; size?: number }) {
  if (type === 'announce') return <MegaphoneIcon size={size} color={color} />
  if (type === 'idea')     return <LightbulbIcon size={size} color={color} />
  if (type === 'upload')   return <UploadIcon    size={size} color={color} />
  if (type === 'buildlog') return <BookOpenIcon  size={size} color={color} />
  return <ChatIcon size={size} color={color} />
}

export function ActivityRow({ type, title, author, timeLabel, first }: Props) {
  const colors = useThemeColors()
  const label = TYPE_LABELS[type]

  return (
    <View style={{
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderTopWidth: first ? 0 : 1,
      borderTopColor: colors.panelLine,
    }}>
      {/* Monochrome icon chip */}
      <View style={{
        width: 28,
        height: 28,
        borderRadius: theme.radius.tag,
        backgroundColor: colors.bg,       // recessed — same as page bg
        borderWidth: 1,
        borderColor: colors.border,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 1,
        flexShrink: 0,
      }}>
        <TypeIcon type={type} color={colors.textMid} size={13} />
      </View>

      {/* Content */}
      <View style={{ flex: 1, minWidth: 0 }}>
        {/* Type label + timestamp */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Text style={{
              fontFamily: MONO_LABEL,
              fontSize: 11,
              fontWeight: '500',
              letterSpacing: 0.5,
              color: colors.textMid,
              textTransform: 'uppercase',
            }}>
              {label}
            </Text>
            {type === 'announce' && (
              <StatusLED on size={6} color={colors.info} offColor={colors.textLow} pulse />
            )}
          </View>
          <Text style={{
            fontFamily: SANS,
            fontSize: 11,
            color: colors.textMid,
            letterSpacing: 0.3,
          }}>
            {timeLabel}
          </Text>
        </View>
        {/* Title */}
        <Text style={{
          fontFamily: SANS,
          fontWeight: '500',
          fontSize: 13,
          color: colors.textHi,
          lineHeight: 18,
        }} numberOfLines={1}>
          {title}
        </Text>
        {/* Author */}
        <Text style={{
          fontFamily: SANS,
          fontSize: 11,
          color: colors.textMid,
          marginTop: 1,
        }}>
          {author}
        </Text>
      </View>
    </View>
  )
}
