import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { H1 } from '../../lib/a11y'
import { MONO_LABEL, SANS } from '../../lib/fonts'
// RETIRED — build logs are team-private (migration 113) and require no
// moderation, so there is nothing to queue. This screen used to list pending board
// posts / comments / build-log entries and open reports for mentor_admins and
// called the moderate-content Edge Function (also retired) and get-reports. Both
// calls, and every read behind them, are gone. Nothing in the app links here; the
// route stays only so a stale bookmark lands on an explanation instead of a 404.
import { Platform, Pressable, Text, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router } from 'expo-router'
import { theme } from '../../lib/theme'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BG     = '#1A1D23'
const FG     = '#E7ECF2'
const MUTED  = '#8A9099'
const BORDER = '#2C3540'

export default function ModQueueRetired() {
  const { width } = useSsrSafeWindowDimensions()

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexDirection: 'row', alignItems: 'center',
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <Text {...H1} style={{
          ...PAGE_TITLE, paddingLeft: titleInset(width),
        }}>
          Mod Queue Retired
        </Text>
      </View>

      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: theme.space.s24 }}>
        <Text style={{
          fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any,
          textAlign: 'center', lineHeight: 22, marginBottom: theme.space.s16, maxWidth: 420,
        }}>
          Build logs are private to your team, so there is no moderation queue.
          Leads and mentors can delete a post directly from the post itself.
        </Text>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/home' as any))}
          style={({ pressed }) => ({
            paddingVertical: 8, paddingHorizontal: 14, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
            borderColor: BUTTON_EDGE, opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text style={{
            fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
            color: cv('var(--muted)', MUTED) as any,
          }}>
            GO BACK
          </Text>
        </Pressable>
      </View>
    </View>
  )
}
