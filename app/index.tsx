import { useEffect } from 'react'
import { View, StyleSheet } from 'react-native'
import { router } from 'expo-router'
import { useAuth } from '../lib/AuthContext'
import { supabase } from '../lib/supabase'
import { Spinner } from '../components/ui'
import { Wordmark } from '../components/ui/Wordmark'

export default function Index() {
  const { session, loading, offlineUserId } = useAuth()

  useEffect(() => {
    if (loading) return
    if (!session) {
      // Offline scouting sign-in (lib/offline/session.ts): scouting only.
      router.replace(offlineUserId ? ('/scout' as any) : '/(auth)/login')
      return
    }
    // This is also where the post-email-confirmation deep link lands (Supabase
    // redirects to the site root with the new session in the URL). A brand-new
    // user has no team yet, so /home would show a broken/empty state — route
    // team-less accounts to /entry (join/claim) instead, same destination as
    // the "Continue" button on the post-signup screen.
    supabase
      .from('team_members')
      .select('team_number', { count: 'exact', head: true })
      .eq('user_id', session.user.id)
      .then(({ count, error }) => {
        // A failed lookup (no network) is not "no team": Home sorts it out.
        router.replace(error || (count && count > 0) ? '/home' : '/entry')
      })
  }, [session, loading, offlineUserId])

  return (
    <View style={styles.container}>
      {/* The loading screen shows the name (owner, 2026-11-19). */}
      <Wordmark size={32} />
      <Spinner size="large" />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 28 },
})
