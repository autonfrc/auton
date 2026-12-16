import { router } from 'expo-router'
import { supabase } from './supabase'
import { offlineReadyAfterSignIn } from './offline/prepare'

/**
 * Where a person goes once they have a session: /home when they are on a team,
 * /entry otherwise (a pending mentor, a team admin waiting on review, or an
 * account with no team). Used by sign-in, the email-code step and password reset.
 * Waits briefly for the offline scouting data, so the app can be closed at once.
 */
export async function routeAfterSignIn(userId: string): Promise<void> {
  const { count } = await supabase
    .from('team_members')
    .select('team_number', { count: 'exact', head: true })
    .eq('user_id', userId)
  // The preparation started with the sign-in itself. No team: nothing to wait for, and
  // a late redirect would take the person out of the join or claim form.
  if (count && count > 0) await offlineReadyAfterSignIn(userId)
  router.replace(count && count > 0 ? '/home' : '/entry')
}
