// The banner a safety contact cannot miss while their team has an open safety
// flag (CTO feedback Phase 5). Mounted once, in BottomNav's content wrapper,
// on every screen; it renders nothing for everyone who is not a safety contact
// (RLS returns them no flags) and nothing on /safety itself. It names no
// person and shows no text: the flag is read on /safety.
import { BUTTON_FILL } from '../../lib/buttonStyles'
import { Platform, Pressable, Text, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, usePathname } from 'expo-router'
import { MONO_LABEL, SANS, VALUE_TEXT } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { useSafetyAlerts } from '../../lib/useSafetyAlerts'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

export function SafetyBanner() {
  const pathname = usePathname()
  const { width } = useSsrSafeWindowDimensions()
  const { openCount } = useSafetyAlerts()
  if (openCount === 0 || pathname === '/safety') return null
  return (
    <View
      testID="safety-banner"
      accessibilityRole="alert"
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap',
        // Space (owner, 2026-11-19): at least 3x the old room above it (30+ px
        // from the window's top edge with the shell's 10px padding on desktop, 26
        // on a phone), and 16 below, clear of the pinned header's 10px cover band
        // (app/+html.tsx, data-ws-top="hdr"), which hid the bottom border at 8.
        // On a phone it is a full-width row above the header (BottomNav), so
        // it no longer clears the menu button (owner, 2026-12-10).
        marginTop: width < 768 ? 12 : 22, marginBottom: width < 768 ? 4 : 16,
        paddingVertical: 10, paddingHorizontal: 14,
        borderWidth: 1, borderRadius: theme.radius.panel,
        borderColor: cv('var(--danger)', theme.colors.danger) as any,
        backgroundColor: cv('var(--danger-10)', 'rgba(229,57,53,0.10)') as any,
      }}
    >
      <View style={{
        minWidth: 22, height: 22, borderRadius: theme.radius.tag, paddingHorizontal: 6,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: cv('var(--danger)', theme.colors.danger) as any,
      }}>
        <Text testID="safety-banner-count" style={{ ...VALUE_TEXT, fontSize: 11, fontWeight: '700', color: '#0C0D0F' }}>
          {openCount}
        </Text>
      </View>
      <Text style={{ flex: 1, minWidth: 160, fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', theme.colors.textHi) as any }}>
        {openCount === 1 ? 'A safety alert needs your attention.' : `${openCount} safety alerts need your attention.`}
      </Text>
      <Pressable
        testID="safety-banner-review"
        onPress={() => router.push('/safety' as any)}
        style={({ pressed }) => ({
          minHeight: 36, justifyContent: 'center', paddingHorizontal: 12,
          borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
          borderColor: cv('var(--fg)', theme.colors.textHi) as any,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', theme.colors.textHi) as any }}>
          REVIEW
        </Text>
      </Pressable>
    </View>
  )
}
