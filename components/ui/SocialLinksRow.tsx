import { Linking, Platform, Pressable, View } from 'react-native'
import { InstagramIcon, YouTubeIcon, XIcon, FacebookIcon, GitHubIcon } from './Icons'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const TEXT_LOW = '#636C78'

// teams.socials (migration 036) is a jsonb map of platform name -> URL,
// populated by direct DB access only (no client write path — locked
// decision, see CLAUDE.md). Keys match the example in that migration's
// header comment exactly: Instagram, YouTube, X, Facebook, GitHub.
const PLATFORMS = [
  { key: 'Instagram', Icon: InstagramIcon },
  { key: 'YouTube',   Icon: YouTubeIcon },
  { key: 'X',         Icon: XIcon },
  { key: 'Facebook',  Icon: FacebookIcon },
  { key: 'GitHub',    Icon: GitHubIcon },
] as const

function openExternal(url: string) {
  Linking.openURL(/^https?:\/\//i.test(url) ? url : `https://${url}`)
}

export function SocialLinksRow({ socials }: { socials?: Record<string, string> | null }) {
  if (!socials) return null
  const present = PLATFORMS.filter(({ key }) => !!socials[key])
  if (present.length === 0) return null

  return (
    <View style={{ flexDirection: 'row', gap: 12, marginTop: 10 }}>
      {present.map(({ key, Icon }) => (
        <Pressable
          key={key}
          onPress={() => openExternal(socials[key])}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <Icon size={16} color={cv('var(--text-low)', TEXT_LOW)} />
        </Pressable>
      ))}
    </View>
  )
}
