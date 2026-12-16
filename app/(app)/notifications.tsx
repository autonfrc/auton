import { MONO_LABEL, SANS, TAG_TEXT, VALUE_TEXT } from '../../lib/fonts'
import React, { useCallback } from 'react'
import { Platform, Text, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { theme } from '../../lib/theme'
import { useTeam } from '../../lib/useTeam'
import { usePersonalNotifications, SHOWN_KINDS } from '../../lib/usePersonalNotifications'
import type { NotificationKind, PersonalNotification } from '../../lib/usePersonalNotifications'
import { NOTIFICATION_KIND_LABEL, NOTIFICATION_TAG_WIDTH } from '../../lib/notificationKinds'
import { DataTable, EMPTY_LABEL, EMPTY_TEXT, PageContainer } from '../../components/ui'
import type { DataColumn } from '../../components/ui'
import { PageTitle } from '../../components/ui/PageTitle'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BG      = '#1A1D23'
const FG      = '#E7ECF2'
const MUTED   = '#8A9099'
const MUTED_50 = MUTED + '80'
const BORDER  = '#2C3540'
const LIVE    = '#58A6FF'
const DANGER  = '#E53935'
const WARN    = '#E8920A'



// Chip text comes from lib/notificationKinds.ts, shared with the /home panel
// (app/(app)/(team)/home.tsx); only the color is decided here.
const KIND_COLOR: Partial<Record<NotificationKind, 'danger' | 'warn'>> = {
  task_overdue: 'danger',
  task_due_soon: 'warn',
  mentor_rejected: 'danger',
  safety_flag: 'danger',
}
function colorFor(kind: NotificationKind): string {
  const c = KIND_COLOR[kind]
  if (c === 'danger') return cv('var(--danger)', DANGER)
  if (c === 'warn') return cv('var(--warn)', WARN)
  return cv('var(--live)', LIVE)
}

export default function Notifications() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber } = useTeam()
  const { items, loading, userId } = usePersonalNotifications(currentTeamNumber)
  const styles = makeStyles()

  // Mark-as-read is now a single deterministic action, not per-row
  // visibility tracking: opening this screen marks every currently-shown,
  // currently-unread notification as read in one UPDATE, scoped by the
  // exact same filters the list query uses (user_id, team_number, kind IN
  // SHOWN_KINDS) so it only ever touches what's actually displayed here.
  //
  // The previous approach (an IntersectionObserver keyed off a DOM
  // data-notif-id attribute spread onto a React Native Pressable) never
  // worked at all — RN Web silently strips unrecognized props from real RN
  // components, so entry.target.dataset.notifId was always undefined and
  // the per-row read call never fired for anyone. Rather than trust a
  // second unverifiable DOM-ref fix, this replaces that whole mechanism
  // with something that has no DOM/ref dependency to get wrong: a plain
  // Supabase UPDATE fired on focus. The Realtime subscription already
  // running inside usePersonalNotifications (and BottomNav's badge) picks
  // up the resulting read_at change and refreshes everywhere live.
  useFocusEffect(useCallback(() => {
    if (!currentTeamNumber || !userId) return
    // supabase-js query builders are lazy thenables — the fetch only fires
    // inside their own .then(), never just from building the chain. A bare
    // statement with no .then()/await here silently never sends the
    // request at all (no error, no rejection — it just never happens).
    // This was the real reason mark-as-read never worked, on any device.
    supabase
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('team_number', currentTeamNumber)
      .in('kind', SHOWN_KINDS)
      .is('read_at', null)
      .then(() => {})
  }, [currentTeamNumber, userId]))

  // Lists rule (owner, 2026-11-12): one table with real columns; stacked rows on a phone.
  const columns: DataColumn<PersonalNotification>[] = [
    { key: 'kind', label: 'KIND', track: '150px', phone: 'badge',
      render: (item) => {
        const chipColor = colorFor(item.kind)
        return (
          <View style={[styles.notifKindChip, { borderColor: chipColor as any, marginTop: 0, width: NOTIFICATION_TAG_WIDTH, alignItems: 'center', paddingHorizontal: 0 }]}>
            <Text style={[styles.notifKindChipText, { color: chipColor as any }]}>
              {NOTIFICATION_KIND_LABEL[item.kind] ?? item.kind}
            </Text>
          </View>
        )
      } },
    { key: 'what', label: 'NOTIFICATION', track: 'minmax(260px, 1fr)', phone: 'title',
      render: (item) => (
        <View style={{ minWidth: 0, flexShrink: 1 }}>
          <Text style={[styles.notifSummary, { marginBottom: 0 }]} numberOfLines={2}>
            {item.title}
            {(item.count ?? 1) > 1 && <Text style={styles.notifCount}>{`  ×${item.count}`}</Text>}
          </Text>
          {!!item.detail && <Text style={styles.notifDetail} numberOfLines={1}>{item.detail}</Text>}
        </View>
      ) },
    { key: 'when', label: 'WHEN', track: '200px',
      render: (item) => (
        <Text style={styles.notifTime}>
          {new Date(item.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).toUpperCase()}
        </Text>
      ) },
    { key: 'unread', label: '', track: '40px', align: 'center', phone: 'hidden',
      // meeting_soon's readAt is always null (synthetic, no backing row); it is never "unread".
      render: (item) => (item.readAt === null && item.kind !== 'meeting_soon' ? <View style={[styles.unreadDot, { marginTop: 0 }]} /> : null) },
  ]

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      <View style={styles.container}>
        <View style={styles.header}>
          <View style={{ flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
            <PageTitle title="Notifications" crumbs={[{ label: 'OVERVIEW', onPress: () => router.push('/home' as any) }]} />
          </View>
        </View>

        <PageContainer>
          <DataTable
            columns={columns}
            rows={items}
            rowKey={(n) => n.id}
            loading={loading}
            skeletonRows={5}
            onRowPress={(item) => { if (item.route) router.push(item.route as any) }}
            rowStyle={(item) => (item.readAt === null && item.kind !== 'meeting_soon' ? { background: 'var(--panel-raised)' } : undefined)}
            empty={
              <View style={{ padding: 20, alignItems: 'center' }}>
                <Text style={styles.emptyText}>NO NOTIFICATIONS</Text>
                <Text style={styles.emptyHint}>
                  You&apos;ll see meeting schedules and announcements here.
                </Text>
              </View>
            }
          />
        </PageContainer>
      </View>
    </View>
  )
}

function makeStyles() {
  return {
    container: { flex: 1 },
    header: {
      minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10,
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      justifyContent: 'space-between' as const,
      borderBottomWidth: 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
    },
    title: { ...PAGE_TITLE },
    centered: { justifyContent: 'center' as const, alignItems: 'center' as const, padding: theme.space.s24 },
    emptyText: { ...EMPTY_LABEL, marginBottom: 6 },
    emptyHint: { ...EMPTY_TEXT, textAlign: 'center' as const },
    listContent: { paddingTop: 4, paddingBottom: theme.space.s48 },
    notifRow: {
      flexDirection: 'row' as const,
      alignItems: 'flex-start' as const,
      paddingHorizontal: theme.space.s16,
      paddingVertical: theme.space.s16,
      borderBottomWidth: 1,
      borderColor: cv('var(--border)', BORDER) as any,
      gap: theme.space.s12,
    },
    notifRowUnread: { backgroundColor: cv('var(--panel-raised)', '#262E37') as any },
    notifRowPressed: { opacity: 0.7 },
    notifKindChip: {
      flexShrink: 0, marginTop: 2,
      paddingHorizontal: 6, paddingVertical: 3,
      borderWidth: 1, borderRadius: theme.radius.tag, borderColor: cv('var(--border)', BORDER) as any,
    },
    notifKindChipText: {
      ...TAG_TEXT, fontWeight: '600' as const,
      color: cv('var(--muted)', MUTED) as any,
      textTransform: 'uppercase' as const,
      letterSpacing: 0.5,
    },
    notifContent: { flex: 1 },
    notifSummary: { fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any, lineHeight: 21, marginBottom: 4 },
    notifTime: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any },
    // How many identical copies this row stands for (lib/groupNotifications.ts).
    notifCount: { ...VALUE_TEXT, fontSize: 13, color: cv('var(--muted)', MUTED) as any },
    // C4: the detail line is a sentence, so it is set in the body font.
    notifDetail: { fontFamily: SANS, fontSize: 13, lineHeight: 18, color: cv('var(--muted)', MUTED) as any },
    unreadDot: {
      width: 6,
      height: 6,
      borderRadius: theme.radius.full,
      backgroundColor: cv('var(--live)', LIVE) as any,
      marginTop: 8,
    },
  }
}
