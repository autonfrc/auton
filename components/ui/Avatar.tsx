import { Image, Platform, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { useAvatarUrl } from '../../lib/avatars'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const BORDER      = '#2C3540'
const SURFACE_ALT = '#262E37'
const MUTED       = '#8A9099'

function getInitials(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

type AvatarProps = {
  userId: string
  displayName: string
  size: number
  /** Overrides the resting border color — e.g. chat's own-message identity
   *  accent. Optional; defaults to the standard neutral border token. */
  borderColor?: string
}

// The one shared avatar used everywhere a user's photo can appear: signed-URL
// photo if they have one, circular initials chip otherwise.
// "Loading," "no avatar set," and "fetch failed" all render identically
// (initials) — there's never a spinner or a flash, the photo just quietly
// swaps in once (if) it resolves. See lib/avatars.ts for the session-lifetime
// signed-URL cache this is built on (avatars bucket is private — migration
// 050 — so every render resolves a fresh-enough signed URL, never a bare
// stored URL).
export function Avatar({ userId, displayName, size, borderColor }: AvatarProps) {
  const url = useAvatarUrl(userId)
  const initials = getInitials(displayName)

  return (
    <View style={{
      width: size, height: size, borderRadius: size / 2,
      borderWidth: 1, borderColor: (borderColor ?? cv('var(--border)', BORDER)) as any,
      backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
      alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
      flexShrink: 0,
    }}>
      {url ? (
        <Image source={{ uri: url }} style={{ width: size, height: size, borderRadius: size / 2 }} />
      ) : (
        <Text style={{
          fontFamily: theme.fonts.monoBold,
          fontSize: Math.max(8, Math.floor(size * 0.38)),
          fontWeight: '700',
          color: cv('var(--muted)', MUTED) as any,
        }}>
          {initials}
        </Text>
      )}
    </View>
  )
}
