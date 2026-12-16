import { SANS, SANS_MED, TAG_TEXT } from '../../lib/fonts'
import { useUploadQueue } from '../../lib/offline/queue'
import { OFFLINE_SCOUTING_VISIBLE } from '../../lib/flags'
import { useAuth as useAuthForQueue } from '../../lib/AuthContext'
import React, { ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Animated, Easing, Platform, Pressable, Text, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, usePathname } from 'expo-router'
import { useReducedMotion } from '../../lib/useReducedMotion'
import { chatTopic, teamTopic, userTopic, useTopic, useTopics } from '../../lib/realtimeTopics'
import { emitRouteChange } from '../../lib/routeChange'
import Constants from 'expo-constants'
import { theme } from '../../lib/theme'
import { Z } from '../../lib/zIndex'
import { SafetyBanner } from './SafetyBanner'
import { ReadOnlyTeamBanner } from './ReadOnlyTeamBanner'
import { ReplayBanner } from './ReplayBanner'
import { CHAT_KEYS, COMPETITION_KEYS, useTeamModules } from '../../lib/teamModules'
import { useTeam } from '../../lib/useTeam'
import { roleLabel as accessRoleLabel, writeCachedAccess } from '../../lib/access'
import { useProfile, type Profile } from '../../lib/useProfile'
import { useHydrated } from '../../lib/useHydrated'
import { afterFirstPaint } from '../../lib/afterPaint'
import { supabase } from '../../lib/supabase'
import { SHOWN_KINDS } from '../../lib/usePersonalNotifications'
import { Avatar } from './Avatar'
import {
  MessageSquareIcon, UsersIcon, FolderIcon, TrophyIcon, GearIcon,
} from './Icons'
import { BackNavProvider, noteRoute, useBackNavState } from '../../lib/backNav'
import { useWindowScrollShell } from '../../lib/windowScroll'
import { kv } from '../../lib/kv'
import { cv } from '../../lib/cv'
type ViewRef_View = React.ComponentRef<typeof View>

const SIDEBAR_BP   = 768   // show sidebar vs bottom bar; sidebar is full-labeled at every width it shows
const IS_WEB = Platform.OS === 'web'

// Mona Sans (UI text) + Monaspace Krypton (tracked labels/wordmark) — self-hosted local
// assets, loaded via expo-font in app/_layout.tsx. NOT Google Fonts.
const MONO     = IS_WEB ? "'Monaspace Krypton', ui-monospace, monospace" : theme.fonts.mono
// SANS_MED: 500-weight sans for small labels (≤11 px) — Mona Sans 500 on web, native.

// CSS variable on web (passes through RN Web normalizeColor), hex fallback on native

// Hex fallbacks
const BG         = '#1A1D23'
const MUTED      = '#8A9099'
const BORDER     = '#2C3540'
const FG         = '#E7ECF2'
const LIVE       = '#58A6FF'
const SECONDARY  = '#2E3640'
const LIVE_40    = LIVE + '66'
const LIVE_10    = LIVE + '1A'
const MUTED_50   = MUTED + '80'

const APP_VERSION = Constants.expoConfig?.version ?? '0.0.0'

type NavItem = {
  key: string; label: string; route: string
  Icon: (p: { size?: number; color?: string }) => React.JSX.Element | null
}

// Five items. Overview is NOT one of them — it is the first chip inside the
// Team tab's own sub-nav (components/ui/TeamTabNav.tsx), and /team redirects
// straight to /home, so tapping Team opens the Overview dashboard with that
// sub-nav above it. Two nav items cannot both own /home: resolveActive returns
// exactly one key, so an Overview item here could never light up once Team
// claimed /home. This also matches docs/design.md's native plan (c), where
// Overview is likewise folded into the Team tab.
//
// `route` is the real generated path, not the source directory: /home lives in
// app/(app)/(team)/ so its path is group-stripped, while /(app)/team,
// /(app)/projects, /(app)/chat, /(app)/competition and /(app)/settings sit
// directly in app/(app)/ and keep the prefix. See CLAUDE.md's expo-router
// route-string rule.
const NAV_ITEMS: NavItem[] = [
  { key:'team',        label:'Team',        route:'/(app)/team',        Icon:UsersIcon         },
  { key:'chat',        label:'Chat',        route:'/(app)/chat',        Icon:MessageSquareIcon },
  { key:'projects',    label:'Projects',    route:'/(app)/projects',    Icon:FolderIcon        },
  { key:'competition', label:'Competition', route:'/(app)/competition', Icon:TrophyIcon        },
  { key:'settings',    label:'Settings',    route:'/(app)/settings',    Icon:GearIcon          },
]

// Route buckets — must match CLAUDE.md's documented Route buckets exactly.
// `team` owns every Team-section destination including /home, so the Team item
// stays lit across the whole section as the user moves between TeamTabNav's
// chips. /build-log belongs to Projects, which will own it once those screens
// are actually reorganised.
//
// `ideas` deliberately has NO matching NAV_ITEM: the restructure drops Ideas
// from the nav, but /ideas and /ideas/[cardId] still exist. Keeping the bucket
// means resolveActive returns a key nothing matches, so no item lights up on
// those routes — better than letting them fall through to the fallback and
// wrongly highlight Team.
const ROUTE_MAP: Record<string, string[]> = {
  team:        ['/home','/team','/schedule','/meeting','/hours','/roster','/mod-queue','/edit-team','/clock-in','/entry','/join','/claim','/notifications','/safety'],
  chat:        ['/chat','/channel'],
  // '/budget' and '/inventory' must both be listed: resolveActive falls
  // through to the 'team' fallback for any unmapped path, so either would
  // otherwise light TEAM while the user is inside a Projects-owned screen.
  // Order is for readability only — matching is by prefix, and neither
  // shares one with the others.
  // '/files' is Projects' (owner, 2026-11-10): it is opened from Projects' Team
  // Tools. It used to be listed under team too, which won because team is first.
  projects:    ['/projects','/build-log','/sub-team','/project','/budget','/inventory','/files'],
  ideas:       ['/ideas'],
  competition: ['/competition','/scout','/match-day','/picklist','/scouting-data','/scouting-leaderboard','/match-form','/assignments','/team-lookup','/profile','/pit-scout','/pit-data'],
  settings:    ['/settings','/legal'],
}

function resolveActive(pathname: string): string {
  for (const [key, prefixes] of Object.entries(ROUTE_MAP)) {
    if (prefixes.some(p => pathname === p || pathname.startsWith(p + '/'))) return key
  }
  return 'team'
}

function roleLabel(role: string | null): string | null {
  // Pending mentors have no team yet, so no badge (as before).
  return role && role !== 'pending_mentor' ? accessRoleLabel(role) || null : null
}

interface BottomNavProps { children: ReactNode }

export function BottomNav({ children }: BottomNavProps) {
  const pathname  = usePathname()
  const { width } = useSsrSafeWindowDimensions()
  const hydrated = useHydrated()
  const activeKey = resolveActive(pathname)
  const { currentMembership, currentTeamNumber, memberships, loading: teamLoading } = useTeam()
  const { profile } = useProfile()
  const isTeamless = !teamLoading && memberships.length === 0

  // Unread-notification badge on the Team nav item. Scoped to the current
  // team via notifications.team_number (migration 107) — a mentor on more
  // than one team sees only their current team's unread count, not a
  // combined total across all of them.
  //
  // .in('kind', SHOWN_KINDS) is load-bearing, not a narrowing convenience:
  // meeting_scheduled (015) writes an unread row to every team member on
  // every meeting created, but is deliberately excluded from SHOWN_KINDS —
  // meeting_soon (usePersonalNotifications.ts) supersedes it for display —
  // so without this filter those rows can never be read anywhere in the app
  // (not on /notifications, not on home's panel) and permanently inflate
  // this badge. Confirmed live: 34 unread meeting_scheduled rows on one team
  // alone before this fix, with the badge lighting up and never clearing.
  // Any future kind added to the DB but not to SHOWN_KINDS would hit the
  // same trap — always filter this query identically to the display query.
  const [unreadCount, setUnreadCount] = useState(0)
  // Offline scouting: entries waiting to upload light the Competition item (lib/offline/queue.ts).
  const queueAuth = useAuthForQueue()
  const { waiting: uploadWaiting } = useUploadQueue(OFFLINE_SCOUTING_VISIBLE ? (queueAuth.session?.user.id ?? queueAuth.offlineUserId) : null)
  const [userId, setUserId] = useState<string | null>(null)
  // The local session is enough for the id (no auth network call), read just
  // after the first paint (lib/afterPaint.ts).
  useEffect(() => afterFirstPaint(() => {
    supabase.auth.getSession().then(({ data }) => setUserId(data.session?.user?.id ?? null))
  }), [])
  const fetchUnreadCount = useCallback(() => {
    if (!userId || !currentTeamNumber) return
    supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('team_number', currentTeamNumber)
      .in('kind', SHOWN_KINDS)
      .is('read_at', null)
      .then(({ count }) => { if (count !== null) setUnreadCount(count) })
  }, [userId, currentTeamNumber])
  // Realtime subscription: an insert (new notification) or update (marked
  // read elsewhere) refires the count fetch immediately without waiting for
  // navigation. Kept separate from the pathname-triggered effect below so
  // this one only tears down/rebuilds the channel when userId/currentTeamNumber
  // actually change, not on every navigation.
  // Migration 168: the user's own private topic (user:<id>).
  useTopic(userId && currentTeamNumber ? userTopic(userId) : null, (e) => {
    if (e.table === 'notifications') fetchUnreadCount()
  })
  // Deterministic fallback, matching checkChatUnread's own pathname-keyed
  // effect below exactly: refetch on every navigation, not only on a
  // Realtime push. Visiting /notifications fires a bulk read_at UPDATE on
  // focus (notifications.tsx) that should also reach here via the
  // subscription above, but Realtime has already been the source of two
  // separate silent-failure bugs this session (the table missing from the
  // publication, then a client update that never actually sent its request)
  // — a plain refetch tied to navigation can't silently do nothing the way
  // a WebSocket push can, so the badge is guaranteed to be correct at least
  // by the time the user lands on the next screen.
  useEffect(() => { fetchUnreadCount() }, [fetchUnreadCount, pathname])

  // Unread-message badge on the Chat nav item. auton:lr:{userId}:{channelId}
  // (chat.tsx / channel/[channelId].tsx) is the existing last-read timestamp
  // mechanism — web-only (see CLAUDE.md/status.md finding), so this is
  // native-inert by design, not an oversight: there is nothing to compare
  // against on native today.
  //
  // Never-visited = not unread, matching chat.tsx's own loadUnreads()
  // exactly (previously this treated "no auton:lr key at all" as
  // automatically unread instead, on the theory that a boolean badge didn't
  // need loadUnreads()'s "avoid a scary count on first visit" concern — but
  // that made a brand-new member's Chat nav dot light up from messages that
  // existed before they ever joined a channel, with no channel in the list
  // itself showing as unread to explain why. Pre-existing content from
  // before you had access to a channel isn't "unread" for you; skip it.
  const [chatUnread, setChatUnread] = useState(false)
  // The channels this user can read (RLS), for the live unread topics below.
  const [navChannelIds, setNavChannelIds] = useState<string[]>([])
  const checkChatUnread = useCallback(async () => {
    if (!IS_WEB || !userId || !currentTeamNumber) { setChatUnread(false); return }
    const { data: channels } = await supabase
      .from('channels')
      .select('id, channel_type')
      .eq('team_number', currentTeamNumber)
    setNavChannelIds(prev => {
      const next = (channels ?? []).map(c => c.id as string).sort()
      return prev.join() === next.join() ? prev : next
    })
    if (!channels || channels.length === 0) { setChatUnread(false); return }

    for (const ch of channels) {
      let lastRead: string | null = null
      try { lastRead = kv.get(`auton:lr:${userId}:${ch.id}`) } catch {}
      if (!lastRead) continue

      // Own messages/announcements never count as unread for yourself — a
      // lead/mentor posting their own announcement must not light up their
      // own Chat badge. Matches chat.tsx's loadUnreads(), which had the same
      // missing filter on the announcements branch until this same fix.
      const { data: latestRows } = ch.channel_type === 'announcements'
        ? await supabase
            .from('announcements')
            .select('created_at')
            .eq('team_number', currentTeamNumber)
            .neq('author_id', userId)
            .order('created_at', { ascending: false })
            .limit(1)
        : await supabase
            .from('messages')
            .select('created_at')
            .eq('channel_id', ch.id)
            .neq('author_id', userId)
            .order('created_at', { ascending: false })
            .limit(1)

      const latest = latestRows?.[0]?.created_at as string | undefined
      if (!latest) continue // no messages/announcements in this channel at all
      if (latest > lastRead) { setChatUnread(true); return }
    }
    setChatUnread(false)
  }, [userId, currentTeamNumber])

  // Re-check on every navigation — clears the dot as soon as the user opens
  // Chat and its channels write a fresh auton:lr: timestamp, without waiting
  // for a reload.
  useEffect(() => { checkChatUnread() }, [checkChatUnread, pathname])

  // Real-time: a new message or announcement anywhere on the team re-checks
  // immediately. Same unfiltered-messages-plus-team-scoped-announcements
  // pattern as chat.tsx's own subscription — RLS scopes the unfiltered one
  // server-side per row before delivery.
  // Migration 168: the private topic of every channel this user can read
  // (chat:<id>) and the team's topic for announcements. Someone else's new
  // message or announcement re-checks; the user's own never counts.
  const chatTopicList = IS_WEB && userId && currentTeamNumber
    ? [teamTopic(currentTeamNumber), ...navChannelIds.map(chatTopic)]
    : []
  useTopics(chatTopicList, (e) => {
    if (e.op !== 'INSERT' || e.author_id === userId) return
    if (e.table === 'messages' || e.table === 'announcements') checkChatUnread()
  })

  // Write role cache so the sync first-paint reads (lib/kv) are always fresh
  useEffect(() => {
    if (!currentTeamNumber || !currentMembership) return
    kv.set('auton:currentTeamNumber', String(currentTeamNumber))
    kv.set(`auton:role:${currentTeamNumber}`, currentMembership.role)
    writeCachedAccess(currentTeamNumber, currentMembership)
  }, [currentTeamNumber, currentMembership])

  const showSidebar = IS_WEB && hydrated && width >= SIDEBAR_BP
  const fullSidebar = IS_WEB && hydrated && width >= 768

  // Mobile collapsed/open drawer state (<768px only). drawerOpen is the
  // logical target; drawerMounted stays true through the close animation so
  // the slide-out plays before the drawer unmounts.
  // M1 (2026-11-03): the drawer moves on a transform (no layout work while it
  // moves), 220ms ease-out in and a little faster out, on the native driver
  // where there is one; the backdrop fades with it. M2: with reduced motion it
  // only fades (100ms) and does not slide.
  // A focused child screen's back target (PageTitle registers it). On a phone
  // the ☰ menu button becomes a ‹ chevron to that target, in the same spot.
  const backNav = useBackNavState()

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerMounted, setDrawerMounted] = useState(false)
  const drawerAnim = useRef(new Animated.Value(0)).current
  const reduceMotion = useReducedMotion()
  const drawerRef = useRef<ViewRef_View>(null)
  const menuButtonRef = useRef<ViewRef_View>(null)

  useEffect(() => {
    if (drawerOpen) {
      setDrawerMounted(true)
      Animated.timing(drawerAnim, {
        toValue: 1, duration: reduceMotion ? 100 : 220,
        easing: Easing.bezier(0.2, 0, 0, 1), useNativeDriver: !IS_WEB,
      }).start()
    } else if (drawerMounted) {
      Animated.timing(drawerAnim, {
        toValue: 0, duration: reduceMotion ? 100 : 176,
        easing: Easing.bezier(0.4, 0, 1, 1), useNativeDriver: !IS_WEB,
      }).start(({ finished }) => {
        if (finished) setDrawerMounted(false)
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawerOpen])

  // M1: Escape closes the drawer; while it is open Tab stays inside it; focus
  // goes to its first link on open and back to the menu button on close (web).
  useEffect(() => {
    if (!IS_WEB || !drawerOpen || !drawerMounted || typeof document === 'undefined') return
    const panel = drawerRef.current as unknown as HTMLElement | null
    const focusables = () => panel
      ? Array.from(panel.querySelectorAll<HTMLElement>('a[href],button,[tabindex]:not([tabindex="-1"]),[role="button"]'))
      : []
    focusables()[0]?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); setDrawerOpen(false); return }
      if (e.key !== 'Tab') return
      const list = focusables()
      if (list.length === 0) return
      const i = list.indexOf(document.activeElement as HTMLElement)
      if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1].focus() }
      else if (!e.shiftKey && (i === -1 || i === list.length - 1)) { e.preventDefault(); list[0].focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      ;(menuButtonRef.current as unknown as HTMLElement | null)?.focus?.()
    }
  }, [drawerOpen, drawerMounted])

  // Close the drawer on navigation — without this it stays open, covering
  // the screen the user just navigated to.
  useEffect(() => { setDrawerOpen(false) }, [pathname])

  // ONE tree for both layouts, with fixed child slots. This used to be two
  // separate `return`s — a row (Sidebar, content) at >=768px and a column
  // (content, hamburger, drawer) below it. React reconciles children by
  // index, so crossing the breakpoint put <Sidebar> where the content
  // wrapper had been, which unmounted {children} and every screen's state
  // with it: half-typed claim forms, the entry segment, build-log drafts.
  //
  // The slots below are positional and must stay that way. Slot 0 collapses
  // to `null` rather than vanishing, which keeps the content wrapper at slot
  // 1 in both layouts, so React reuses that node and never unmounts the
  // subtree. Everything that differs between layouts is now a STYLE change
  // (flexDirection/padding/gap), which only re-renders.
  //
  // Do not reintroduce an early `return` here, and do not wrap {children} in
  // anything conditional — a breakpoint crossing must stay invisible to
  // every screen's useState.
  const outerPad = 10
  const outerGap = 16
  // Any route change closes every open popover, menu and dialog (lib/routeChange.ts).
  useEffect(() => { noteRoute(pathname); emitRouteChange() }, [pathname])
  // Window scrolling (flag WINDOW_SCROLL, lib/windowScroll.ts): off by default.
  useWindowScrollShell(pathname)

  return (
    <View
      // Group 5 (CLS): the static HTML is rendered without a window width, so
      // it is the phone layout (no sidebar). On a wide screen that first paint
      // jumped 250px sideways when the sidebar arrived; app/+html.tsx hides the
      // frame there until hydration. Phones keep the instant static paint.
      {...(IS_WEB && !hydrated ? ({ dataSet: { prehydrate: '1' } } as object) : null)}
      style={{
      flex: 1,
      flexDirection: showSidebar ? 'row' : 'column',
      // RN's default is already 'relative'; stated explicitly because the
      // hamburger and drawer below position against this element.
      position: 'relative',
      backgroundColor: cv('var(--bg)', BG) as any,
      padding: showSidebar ? outerPad : 0,
      gap: showSidebar ? outerGap : 0,
      overflow: 'visible',
    }}>
      {/* Slot 0 — sidebar chrome. Null, never absent, on mobile. */}
      {showSidebar
        ? <Sidebar full={fullSidebar} activeKey={activeKey} liveRole={currentMembership?.role ?? null} liveTeamNumber={currentTeamNumber} profile={profile} isTeamless={isTeamless} unreadCount={unreadCount} chatUnread={chatUnread} uploadWaiting={uploadWaiting} />
        : null}

      {/* Slot 1 — the content wrapper. Structurally identical in both
          layouts; this is the node whose stability the whole arrangement
          exists to protect.

          Root-cause fix for mobile edge spacing: the sidebar layout gets its
          offset structurally from outerPad/outerGap; the sidebar-less
          (<768px) layout had none at all, so every screen's header/content
          sat flush against the physical edge. One paddingHorizontal here
          fixes it for every screen at once — do not re-add per-screen
          edgePad/getPageHorizontalPad patches on top of this, that would
          double the inset. */}
      {/* role="main" (owner, 2026-11-24; axe audit): the page content is the
          main landmark, so screen readers can jump straight to it. */}
      {/* Slot 0b — phone banners (owner, 2026-12-10): a full-width row ABOVE the
          header row and its menu button, never beside the title, so ☰ and the
          title line up the same with or without a banner. Null on desktop. */}
      {!showSidebar ? (
        <View {...({ dataSet: { wsBanners: '1' } } as object)} style={{ paddingHorizontal: 16 }}>
          <SafetyBanner />
          <ReadOnlyTeamBanner />
          <ReplayBanner />
        </View>
      ) : null}

      <View role="main" style={{ flex: 1, minWidth: 0, overflow: 'visible', paddingHorizontal: 16 }}>
        {/* Always mounted, in a fixed first position, so {children} keeps its
            place in the tree (see above); it renders nothing unless the viewer
            is a safety contact with an open flag (CTO feedback Phase 5). */}
        {/* Phone: the banners clear the ☰ only where it shows; on a page whose
            back button took its spot they line up with that header (owner, 2026-12-03). */}
        {/* Desktop: the banners sit above the page header, inside the content
            column. On a phone they are rendered above the menu button instead
            (the slot before this one), so they never sit beside the title. */}
        {showSidebar ? <SafetyBanner /> : null}
        {showSidebar ? <ReadOnlyTeamBanner /> : null}
        {showSidebar ? <ReplayBanner /> : null}
        {/* The page header and tab row always stay visible while the page
            scrolls (with window scrolling on they are sticky; lib/windowScroll.ts).
            Hide-on-scroll was tried twice (2026-11-10/11, 2026-11-14/15) and
            removed both times on the owner's instruction; do not bring it back
            without a fresh request. */}
        <BackNavProvider value={backNav.ctx}>{children}</BackNavProvider>
      </View>

      {/* Hamburger: an overlay, but height-capped to exactly
          theme.layout.pageHeaderHeight (the same constant every screen's
          own header uses) instead of the full page — BottomNav can't see
          into each screen's header markup to truly share its flex row (see
          CLAUDE.md: every screen renders its own header locally, no shared
          header component exists), so this is the closest single-file
          equivalent: it only ever overlaps the header band, body content
          below is untouched at full width. pointerEvents="box-none" lets
          taps reach the screen's own header content (back buttons, etc.)
          everywhere except the hamburger's own hit box. */}
      {/* Slot 2 — hamburger. Was implicitly mobile-only by living in the
          mobile branch; now gated explicitly on !showSidebar. */}
      {!showSidebar && !drawerMounted && (
        <View
          pointerEvents="box-none"
          {...({ dataSet: { wsMenu: '1' } } as object)}
          // marginBottom: with window scrolling the row is sticky and first in the
          // column (app/+html.tsx), so it must take no height; ignored while absolute.
          style={{ position: 'absolute', top: -2, left: 0, right: 0, height: theme.layout.pageHeaderHeight, marginBottom: -theme.layout.pageHeaderHeight, flexDirection: 'row', alignItems: 'center' }}
        >
          {backNav.target ? (
            // Child screen (owner, 2026-12-03): no menu button; the page's own
            // labeled back button ("‹ PROJECTS", PageTitle) sits in this spot.
            null
          ) : (
            <Pressable
              ref={menuButtonRef as any}
              onPress={() => setDrawerOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="Open navigation"
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
            >
              <Text style={{ fontSize: 24, lineHeight: 24, color: cv('var(--muted)', MUTED) as any }}>☰</Text>
            </Pressable>
          )}
        </View>
      )}

      {/* Slot 3 — mobile drawer, same explicit gate. */}
      {!showSidebar && drawerMounted && (
        <>
          <Animated.View
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: Z.nav, opacity: drawerAnim, backgroundColor: 'rgba(0,0,0,0.6)' }}
          >
            <Pressable
              onPress={() => setDrawerOpen(false)}
              accessibilityRole="button"
              accessibilityLabel="Close navigation"
              {...(IS_WEB ? ({ tabIndex: -1 } as object) : null)}
              style={{ flex: 1 }}
            />
          </Animated.View>
          <Animated.View
            ref={drawerRef as any}
            accessibilityViewIsModal
            {...(IS_WEB ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': 'Navigation' } as object) : null)}
            style={{
              position: 'absolute', top: 0, bottom: 0, left: 0, width: 224, zIndex: Z.drawer,
              transform: [{ translateX: drawerAnim.interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 0 : -224, 0] }) }],
              opacity: reduceMotion ? drawerAnim : 1,
              ...(IS_WEB ? { position: 'fixed' as any, top: 0, bottom: 0, height: '100dvh' as any } : null),
            }}
          >
            <Sidebar full widthOverride={224} drawerOpen={drawerOpen} drawerAnim={drawerAnim} reduceMotion={reduceMotion} activeKey={activeKey} liveRole={currentMembership?.role ?? null} liveTeamNumber={currentTeamNumber} profile={profile} isTeamless={isTeamless} unreadCount={unreadCount} chatUnread={chatUnread} uploadWaiting={uploadWaiting} />
          </Animated.View>
        </>
      )}
    </View>
  )
}


function Sidebar({ full, activeKey, liveRole, liveTeamNumber, profile, isTeamless, unreadCount, chatUnread, uploadWaiting = 0, widthOverride, drawerOpen, drawerAnim, reduceMotion }: {
  full: boolean; activeKey: string; liveRole: string | null; liveTeamNumber: number | null
  profile: Profile | null; isTeamless: boolean; unreadCount: number; chatUnread: boolean; uploadWaiting?: number; widthOverride?: number
  drawerOpen?: boolean; drawerAnim?: Animated.Value; reduceMotion?: boolean
}) {
  const [hoveredItem, setHoveredItem] = useState<number | null>(null)

  // B20 (polish v2, Group 3): on web the active item's blue edge is ONE marker
  // that slides to the new item (220ms, ease in and out) instead of one edge
  // going out and another coming on. It follows the active item's hover nudge
  // with the item's own 150ms. First placement does not slide.
  const itemEls = useRef<(HTMLElement | null)[]>([])
  const navBoxRef = useRef<ViewRef_View>(null)
  const markerCause = useRef<'move' | 'hover'>('move')
  const lastActive = useRef(activeKey)
  const [marker, setMarker] = useState<{ x: number; y: number; h: number; show: boolean; ready: boolean }>({ x: 0, y: 0, h: 0, show: false, ready: false })
  // Per-team modules (migration 194): Chat and Competition leave the nav when
  // the team admin turns Chat or Scouting off. Hidden, never disabled.
  const modules = useTeamModules()
  // Since 202 a section leaves the nav when none of its parts is on.
  const navItems = NAV_ITEMS.filter((it) =>
    !(it.key === 'chat' && !modules.anyOn(CHAT_KEYS)) && !(it.key === 'competition' && !modules.anyOn(COMPETITION_KEYS)))
  const activeIndex = navItems.findIndex((it) => it.key === activeKey)
  const placeMarker = useCallback(() => {
    if (!IS_WEB) return
    const el = activeIndex >= 0 ? itemEls.current[activeIndex] : null
    if (!el) { setMarker((m) => (m.show ? { ...m, show: false } : m)); return }
    const nudge = hoveredItem === activeIndex ? 4 : 0
    const next = { x: el.offsetLeft + nudge, y: el.offsetTop, h: el.offsetHeight }
    setMarker((m) => (m.x === next.x && m.y === next.y && m.h === next.h && m.show
      ? m
      : { ...next, show: true, ready: m.show }))
  }, [activeIndex, hoveredItem])
  useLayoutEffect(() => {
    markerCause.current = lastActive.current !== activeKey ? 'move' : 'hover'
    lastActive.current = activeKey
    placeMarker()
  }, [activeKey, hoveredItem, full, widthOverride, placeMarker])
  useEffect(() => {
    if (!IS_WEB || typeof ResizeObserver === 'undefined') return
    const box = navBoxRef.current as unknown as HTMLElement | null
    if (!box) return
    const ro = new ResizeObserver(() => { markerCause.current = 'move'; placeMarker() })
    ro.observe(box)
    return () => ro.disconnect()
  }, [placeMarker])

  // Native-only glow pulse (web uses .led-wordmark CSS animation) — belongs
  // here, not BottomNav, since Sidebar is the only component that renders
  // the wordmark this animates.
  const glowAnim = useRef(new Animated.Value(1)).current
  const reducedGlow = useReducedMotion()
  useEffect(() => {
    // M2: no breathing glow when the system asks for less motion.
    if (IS_WEB || reducedGlow) return
    Animated.loop(
      Animated.sequence([
        Animated.timing(glowAnim, { toValue: 0.6, duration: 1200, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
        Animated.timing(glowAnim, { toValue: 1,    duration: 1200, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
      ])
    ).start()
  }, [glowAnim, reducedGlow])

  // Cache read — applied right after mount (not in the useState initializer) so the first
  // client render matches the server-rendered HTML; shown before useTeam resolves in the parent
  const [cachedRole, setCachedRole] = useState<string | null>(null)
  useEffect(() => {
    const tn = kv.get('auton:currentTeamNumber')
    if (tn) setCachedRole(kv.get(`auton:role:${tn}`))
  }, [])

  // isTeamless is only true once teamLoading has genuinely resolved to zero
  // memberships — unlike liveRole being null, which is ALSO true transiently
  // while still loading. Without this, leaving a team left cachedRole (a
  // mount-only read, never invalidated since Sidebar persists across
  // navigation) permanently masking the real "no team" state: liveRole
  // correctly went null, but `?? cachedRole` fell back to the stale
  // mentor_admin cached from before the leave, and no re-render ever
  // corrects it short of a full refresh remounting this component.
  const role = isTeamless ? null : (liveRole ?? cachedRole)
  const label = roleLabel(role)
  const teamNum = liveTeamNumber ? String(liveTeamNumber) : ''
  // Owner, 2026-11-12: the desktop sidebar is 256px (was 224) with 17px labels;
  // the phone drawer keeps 224 (widthOverride).
  const sideWidth = widthOverride ?? (full ? 256 : 64)

  // On web: render as native <div class="panel"> so the CSS gradient class actually
  // reaches the DOM. RN Web's View.pickProps() silently strips className.
  const inner = (
    <>
      {/* Wordmark — this divider and every screen's page-header hairline must
           sit on the same pixel row (A3). The sidebar is a panel with a 1px
           top border and the page header is not, so the wordmark block is 1px
           shorter than pageHeaderHeight; at 72 it sat 1px low. */}
      <View style={{
        height: theme.layout.pageHeaderHeight - 1, flexShrink: 0,
        alignItems: 'center', justifyContent: 'center',
        paddingHorizontal: 8,
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        {/* No haze behind the lockup (owner, 2026-11-26): the dark pool and the
            letter glow were removed; the wordmark sits on the header's own grey. */}
        <View style={{ alignItems: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={{
              fontFamily: MONO, fontSize: 22, fontWeight: '700',
              letterSpacing: 7, color: cv('var(--fg)', FG) as any, position: 'relative',
            }}>
              AUTON
            </Text>

            {IS_WEB
              ? React.createElement('div', { className: 'led-wordmark', style: { position: 'relative' } })
              : <Animated.View style={{ width: 7, height: 7, backgroundColor: cv('var(--live)', theme.colors.info) as any, opacity: glowAnim }} />
            }
          </View>
          {full && (
            <Text style={{
              fontFamily: SANS_MED, fontSize: 12, fontWeight: '500', letterSpacing: 0.6,
              color: cv('var(--muted)', MUTED) as any, marginTop: 6, position: 'relative',
            }}>
              FRC TEAM OPS
            </Text>
          )}
        </View>
      </View>

      {/* Nav items */}
      <View
        ref={navBoxRef}
        {...(IS_WEB ? ({ dataSet: { navmarked: '1' } } as object) : null)}
        style={{ flex: 1, paddingTop: 16, paddingHorizontal: full ? 12 : 8, gap: 4, ...(IS_WEB && widthOverride !== undefined ? { flex: '0 0 auto' as any } : null) }}
      >
        {IS_WEB && React.createElement('div', {
          className: 'slide-marker',
          'data-ready': marker.ready ? '1' : '0',
          'aria-hidden': true,
          style: {
            left: 0, top: 0, width: 3, height: marker.h, zIndex: 1,
            background: 'var(--live)',
            transform: `translate(${marker.x}px, ${marker.y}px)`,
            opacity: marker.show ? 1 : 0,
            ...(markerCause.current === 'hover' && marker.ready ? { transition: 'transform 150ms ease' } : null),
          },
        })}
        {navItems.map((item, i) => {
          const isActive  = item.key === activeKey
          const isHovered = hoveredItem === i
          // Teamless accounts may reach Settings and Team (Team routes to
          // /team, which redirects to /home, which the layout guard bounces to
          // /entry — that redirect IS the join/claim flow, so Team stays
          // active rather than reading as broken). The exception moved back to
          // `team` when the Overview item was folded into this one.
          // Chat/Projects/Competition are genuinely unreachable without a team
          // and stay greyed out.
          const isDisabled = isTeamless && item.key !== 'settings' && item.key !== 'team'

          if (IS_WEB) {
            // A real link (F1): reachable by Tab, opened by Enter, announced as
            // the current page. The .nav-item class keeps the original look.
            return React.createElement(
              'a',
              {
                key: item.key,
                ref: (el: HTMLElement | null) => { itemEls.current[i] = el },
                href: isDisabled ? undefined : item.route.replace('/(app)', ''),
                'aria-current': isActive ? 'page' : undefined,
                'aria-disabled': isDisabled || undefined,
                tabIndex: isDisabled ? -1 : 0,
                className: isActive ? 'nav-item active' : 'nav-item',
                style: {
                  display: 'flex', flexDirection: 'row', alignItems: 'center',
                  position: 'relative',
                  gap: 12,
                  paddingLeft:   full ? 12 : 10,
                  paddingRight:  full ? 12 : 10,
                  // 14 top/bottom -> 44px min height (16px icon + 14+14) —
                  // the icon-only tablet-width sidebar (768-1024) was 38px,
                  // under the 44px touch-target floor.
                  paddingTop: 14, paddingBottom: 14,
                  ...(isDisabled ? { opacity: 0.4, cursor: 'default', pointerEvents: 'none' as any } : null),
                },
                onClick:      isDisabled ? undefined : (e: any) => { e.preventDefault(); router.push(item.route as any) },
                onMouseEnter: isDisabled ? undefined : () => setHoveredItem(i),
                onMouseLeave: isDisabled ? undefined : () => setHoveredItem(null),
              },
              // Icon (accent hairline handled by CSS .nav-item.active border-left-color: var(--live)),
              // wrapped so the unread-notification dot (Team item only) can
              // anchor to the icon itself rather than the whole row.
              React.createElement(
                'div',
                { style: { position: 'relative', display: 'flex', flexShrink: 0 } },
                React.createElement(item.Icon, { size: 20, color: isActive || isHovered ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED) }),
                item.key === 'team' && unreadCount > 0 && React.createElement('span', {
                  style: {
                    position: 'absolute', top: -3, right: -3,
                    width: 8, height: 8, borderRadius: theme.radius.full,
                    backgroundColor: 'var(--live)',
                  },
                }),
                item.key === 'chat' && chatUnread && React.createElement('span', {
                  style: {
                    position: 'absolute', top: -3, right: -3,
                    width: 8, height: 8, borderRadius: theme.radius.full,
                    backgroundColor: 'var(--live)',
                  },
                }),
                item.key === 'competition' && uploadWaiting > 0 && React.createElement('span', {
                  'data-testid': 'nav-upload-waiting', title: `${uploadWaiting} scouting ${uploadWaiting === 1 ? 'entry' : 'entries'} waiting to upload`,
                  style: {
                    position: 'absolute', top: -3, right: -3,
                    width: 8, height: 8, borderRadius: theme.radius.full,
                    backgroundColor: 'var(--muted)',
                  },
                }),
              ),
              // Label
              full && React.createElement(
                'span',
                {
                  style: {
                    // A raw span, so it takes the type step itself (see app/_layout.tsx).
                    fontFamily: SANS, fontSize: 'calc(17px * var(--type-step, 1))', flex: 1,
                    color: isActive ? 'var(--fg)' : 'var(--muted)',
                    fontWeight: isActive ? '600' : '500',
                  }
                },
                item.label
              ),
            )
          }

          // Native: Pressable
          return (
            <Pressable
              key={item.key}
              testID={`nav-${item.key}`}
              disabled={isDisabled}
              style={{
                flexDirection: 'row', alignItems: 'center', gap: 12,
                paddingHorizontal: full ? 12 : 10, paddingVertical: 14,
                position: 'relative' as const,
                ...(isActive ? { backgroundColor: SECONDARY, borderWidth: 1, borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any } : {}),
                ...(isDisabled ? { opacity: 0.4 } : null),
              }}
              onPress={isDisabled ? undefined : () => router.push(item.route as any)}
              onHoverIn={isDisabled ? undefined : () => setHoveredItem(i)}
              onHoverOut={isDisabled ? undefined : () => setHoveredItem(null)}
            >
              <View style={{
                position: 'absolute', left: 0, top: 0, bottom: 0,
                width: 1,
                backgroundColor: isActive ? cv('var(--live)', theme.colors.info) as any : 'transparent',
              }} />
              <View style={{ position: 'relative' as const }}>
                <item.Icon size={20} color={isActive || isHovered ? FG : MUTED} />
                {item.key === 'team' && unreadCount > 0 && (
                  <View style={{
                    position: 'absolute', top: -3, right: -3,
                    width: 8, height: 8, borderRadius: theme.radius.full,
                    backgroundColor: cv('var(--live)', theme.colors.info) as any,
                  }} />
                )}
                {item.key === 'chat' && chatUnread && (
                  <View style={{
                    position: 'absolute', top: -3, right: -3,
                    width: 8, height: 8, borderRadius: theme.radius.full,
                    backgroundColor: cv('var(--live)', theme.colors.info) as any,
                  }} />
                )}
              </View>
              {full && (
                <Text style={{
                  fontFamily: SANS, fontSize: 17, flex: 1,
                  color: isActive ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--muted)', theme.colors.textMid) as any,
                  fontWeight: isActive ? '600' : '500',
                }}>
                  {item.label}
                </Text>
              )}
            </Pressable>
          )
        })}
      </View>

      {/* Footer — desktop sidebar only; the mobile drawer omits it entirely. */}
      {full && widthOverride === undefined && (
        <View style={{ paddingHorizontal: 12, paddingTop: 16, gap: 6 }}>
          {!!profile && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <Avatar userId={profile.id} displayName={profile.display_name} size={28} />
              <Text numberOfLines={1} style={{
                fontFamily: SANS, fontSize: 13, fontWeight: '500', flex: 1,
                color: cv('var(--fg)', FG) as any,
              }}>
                {profile.display_name}
              </Text>
            </View>
          )}
          {!!label && (
            <View style={{
              alignSelf: 'flex-start',
              // G1: a role is not a live signal: neutral outline.
              borderWidth: 1, borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any,
              backgroundColor: 'transparent',
              paddingHorizontal: 8, paddingVertical: 4, borderRadius: theme.radius.tag,
            }}>
              <Text style={{ ...TAG_TEXT, color: cv('var(--fg)', FG) as any }}>
                {label}
              </Text>
            </View>
          )}
          <Text style={{
            fontFamily: SANS_MED, fontSize: 11, marginLeft: 5,
            letterSpacing: 0.5, color: cv('var(--muted-50)', MUTED_50) as any,
          }}>
            v{APP_VERSION}{!!teamNum && ` · TEAM ${teamNum}`}
          </Text>
        </View>
      )}

      {/* Mobile drawer footer — separate fixed-position block, independent
          of any parent container height/overflow constraints. */}
      {full && widthOverride !== undefined && (
        <Animated.View style={{
          paddingHorizontal: 12, paddingTop: 16, gap: 6,
          ...(IS_WEB ? {
            position: 'fixed' as any, bottom: 'calc(16px + var(--sab, 0px))' as any, width: 224,
            paddingHorizontal: 12, gap: 6,
            backgroundColor: cv('var(--panel)', theme.colors.surface) as any,
            zIndex: Z.drawer,
            // M1: the drawer container is transformed, so this fixed block is
            // positioned (and moves) with it; no animation of its own.
            left: 0,
            borderLeftWidth: 1, borderLeftColor: cv('var(--border)', BORDER) as any,
            borderRightWidth: 1, borderRightColor: cv('var(--border)', BORDER) as any,
          } : null),
        }}>
          {!!profile && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <Avatar userId={profile.id} displayName={profile.display_name} size={28} />
              <Text numberOfLines={1} style={{
                fontFamily: SANS, fontSize: 13, fontWeight: '500', flex: 1,
                color: cv('var(--fg)', FG) as any,
              }}>
                {profile.display_name}
              </Text>
            </View>
          )}
          {!!label && (
            <View style={{
              alignSelf: 'flex-start',
              // G1: a role is not a live signal: neutral outline.
              borderWidth: 1, borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any,
              backgroundColor: 'transparent',
              paddingHorizontal: 8, paddingVertical: 4, borderRadius: theme.radius.tag,
            }}>
              <Text style={{ ...TAG_TEXT, color: cv('var(--fg)', FG) as any }}>
                {label}
              </Text>
            </View>
          )}
          <Text style={{
            fontFamily: SANS_MED, fontSize: 11, marginLeft: 5,
            letterSpacing: 0.5, color: cv('var(--muted-50)', MUTED_50) as any,
          }}>
            v{APP_VERSION}{!!teamNum && ` · TEAM ${teamNum}`}
          </Text>
        </Animated.View>
      )}
    </>
  )

  if (IS_WEB) {
    // Native div: className="panel" actually reaches the DOM (unlike RN View).
    // "sidebar-panel" is the locked hook (2026-08-04) that lets app/+html.tsx
    // target only this sidebar for the overhead sheen — every other .panel
    // is flat. Do not remove this class or add it to any other surface.
    return React.createElement('nav', {
      // The site navigation landmark (owner, 2026-11-24; axe audit): a <nav>
      // with the same class and style as the old <div>.
      'aria-label': 'Main',
      className: 'panel sidebar-panel',
      // Window scrolling keeps the desktop sidebar sticky (lib/windowScroll.ts);
      // the phone drawer (widthOverride) is already fixed.
      ...(widthOverride === undefined ? { 'data-ws-side': '1' } : null),
      style: {
        width: sideWidth,
        display: 'flex', flexDirection: 'column',
        paddingBottom: 16,
        overflow: 'hidden',
        flexShrink: 0,
        ...(widthOverride !== undefined ? { height: '100%' as any, overflow: 'visible' as any, position: 'relative' as any } : null),
      }
    }, inner)
  }

  return (
    <View style={{
      width: sideWidth, flexDirection: 'column', paddingBottom: 16,
      // The drawer fills its full-height container; sized by content, the items (flex 1)
      // collapsed onto each other (Test Lab, 2026-12-01).
      ...(widthOverride !== undefined ? { flex: 1 } : null),
      borderRadius: theme.radius.panel, overflow: 'hidden',
      backgroundColor: '#181A1C',
      borderWidth: 1, borderColor: cv('var(--border)', theme.colors.border) as any,
      shadowColor: '#000', shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.6, shadowRadius: 16, elevation: 8,
    }}>
      {inner}
    </View>
  )
}

