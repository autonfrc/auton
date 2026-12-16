import { useEffect } from 'react'
import { Linking, Platform, Text, View } from 'react-native'
import { router } from 'expo-router'
import { theme } from '../../lib/theme'
import { SANS } from '../../lib/fonts'
import { ExternalLink } from './ExternalLink'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

// The legal and info pages moved to the landing site (autonfrc.com/privacy,
// /terms, /safety, /guidelines) on 2026-10-13. The old in-app routes
// (/legal/privacy and friends) stay as this stub so a bookmarked or emailed
// link still lands on the right page. vercel.json redirects the same paths at
// the server; this covers client-side navigation and native.
export function LegalRedirect({ to, title }: { to: string; title: string }) {
  useEffect(() => {
    if (IS_WEB) {
      if (typeof window !== 'undefined') window.location.replace(to)
      return
    }
    Linking.openURL(to)
    if (router.canGoBack()) router.back()
  }, [to])

  return (
    <View style={{ flex: 1, padding: theme.space.s24, backgroundColor: cv('var(--bg)', theme.colors.bg) as any }}>
      <Text style={{ fontFamily: SANS, fontSize: 15, lineHeight: 22, color: cv('var(--muted)', theme.colors.textMid) as any }}>
        {'The '}{title}{' has moved. '}
        <ExternalLink href={to} style={{ color: cv('var(--fg)', theme.colors.textHi) as any, textDecorationLine: 'underline' }}>
          Open it
        </ExternalLink>
        .
      </Text>
    </View>
  )
}
