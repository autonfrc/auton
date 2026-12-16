import { offlineAllowedPath } from '../../lib/offline/session'
import { startUploadRunner } from '../../lib/offline/queue'
import { useEffect, useRef } from 'react'
import { WebFontPreloads } from '../../components/ui/WebFontPreloads'
import { View } from 'react-native'
import { Stack, router, usePathname } from 'expo-router'
import { useAuth } from '../../lib/AuthContext'
import { useTeam, TeamProvider } from '../../lib/useTeam'
import { useTeamModules } from '../../lib/teamModules'
import { ProfileProvider } from '../../lib/useProfile'
import { BottomNav } from '../../components/ui'
import { useThemeColors } from '../../lib/ThemeContext'
import { clearUserDC } from '../../lib/dataCache'
import { clearAllCachedAccess } from '../../lib/access'
import { usePrefetchRouteCode } from '../../lib/prefetchRoutes'

// TeamProvider lives here, not at the true app root: this layout unmounts
// whenever the user leaves the (app) route group (sign-out navigates to the
// sibling (auth) group), so the provider's lifetime is naturally scoped to
// one continuously-authenticated (app) session — no manual reset-on-sign-out
// needed, and no stale team data can leak into a different user's session.
export default function AppLayout() {
  return (
    <TeamProvider>
      <ProfileProvider>
        {/* Group 5: the signed-in app preloads all of its fonts (lib/webFonts.ts). */}
        <WebFontPreloads set="all" />
        <AppLayoutInner />
      </ProfileProvider>
    </TeamProvider>
  )
}

function AppLayoutInner() {
  const { session, loading, offlineUserId } = useAuth()
  const { memberships, loading: teamLoading, loadFailed: teamLoadFailed } = useTeam()
  const pathname = usePathname()
  const colors = useThemeColors()
  const prevUserIdRef = useRef<string | null>(null)

  // Every screen's code loads in the background once the app is up, so a tab
  // opens at once instead of showing an empty frame (lib/prefetchRoutes.ts).
  usePrefetchRouteCode(!!session)

  // Offline scouting (lib/offline/queue.ts): waiting entries upload by themselves.
  useEffect(() => { startUploadRunner() }, [])

  // Offline scouting sign-in (lib/offline/session.ts): scouting pages only.
  useEffect(() => {
    if (!loading && !session && offlineUserId && !offlineAllowedPath(pathname)) router.replace('/scout' as any)
  }, [loading, session, offlineUserId, pathname])

  useEffect(() => {
    if (!loading && !session && !offlineUserId) {
      router.replace('/(auth)/login')
    }
  }, [session, loading, offlineUserId])

  // Teamless lockdown: an authenticated user with zero team memberships may
  // only be on /entry, /claim, or /join (join/claim are their own top-level
  // routes — app/(app)/claim.tsx and app/(app)/join.tsx, not sub-paths of
  // /entry despite the old comment here implying otherwise; no /(auth)/
  // variants of either exist), /settings (to leave/delete their account),
  // or /legal/* (ToS/Privacy/Safety/Guidelines must stay reachable
  // regardless of team status) — every other route bounces to /entry.
  // Depends on `pathname` so this re-checks on every navigation, not just
  // the initial mount.
  // A pending mentor (waiting for the team admin's approval) has a membership
  // row but no access yet, so for routing they count as teamless: /entry shows
  // them their waiting state (migration 148).
  const activeMemberships = memberships.filter((m) => m.role !== 'pending_mentor')
  useEffect(() => {
    // A load that failed (no network, nothing kept) means "unknown", not "no team".
    if (loading || !session || teamLoading || teamLoadFailed) return
    if (activeMemberships.length > 0) return
    if (memberships.length > 0 && (pathname.startsWith('/join') || pathname.startsWith('/claim'))) {
      router.replace('/entry')
      return
    }
    const allowed = pathname === '/entry'
      || pathname.startsWith('/claim')
      || pathname.startsWith('/join')
      || pathname.startsWith('/settings')
      || pathname.startsWith('/legal')
    if (!allowed) router.replace('/entry')
  }, [loading, session, teamLoading, teamLoadFailed, memberships, activeMemberships.length, pathname])

  // Single-team enforcement: a user who already has a team membership may
  // never reach /entry, /join, or /claim — those are the join/claim flow,
  // and a user with a team has nothing to do there. Redirect straight home.
  useEffect(() => {
    if (loading || !session || teamLoading) return
    if (activeMemberships.length === 0) return
    const blocked = pathname === '/entry' || pathname.startsWith('/join') || pathname.startsWith('/claim')
    if (blocked) router.replace('/home')
  }, [loading, session, teamLoading, activeMemberships.length, pathname])

  // Per-team modules (migration 194): a page whose area the team turned off
  // sends people home. Convenience only: the database hides the data anyway.
  const modules = useTeamModules()
  useEffect(() => {
    // Feature controls (202): a page whose features are all off sends people home.
    if (!modules.pathAllowed(pathname)) router.replace('/home')
  }, [pathname, modules.off])

  // Clear Tier-2 data cache when a user signs out so the next user never sees stale data
  useEffect(() => {
    if (session?.user?.id) {
      prevUserIdRef.current = session.user.id
    } else if (!session && !offlineUserId && !loading && prevUserIdRef.current) {
      clearUserDC(prevUserIdRef.current)
      clearAllCachedAccess()
      prevUserIdRef.current = null
    }
  }, [session, loading, offlineUserId])

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, overflow: 'visible' }}>
      <BottomNav>
        <Stack screenOptions={{ headerShown: false }} />
      </BottomNav>
    </View>
  )
}
