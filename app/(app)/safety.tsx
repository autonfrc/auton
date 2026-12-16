// Safety alerts (CTO feedback Phase 5, migration 153). Only the team's safety
// contacts see anything here: the team admin, plus the adults the team admin
// named in Settings > Safety Contacts. RLS returns no flags to anyone else.
//
// A flag is raised by the server (no AI, no outside service) when a member
// writes something that reads as self-harm (the text is saved as normal) or
// as harassment of someone else (the text is not saved). The contact reads the
// text here, opens it in context, and marks the flag Checked In or False Alarm,
// with an optional note. Changes are audit-logged without the text. A false
// alarm is deleted 7 days after it was marked; other flags stay until the
// team's data is deleted.
import { PageTitle } from '../../components/ui/PageTitle'
import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../lib/buttonStyles'
import { H1 } from '../../lib/a11y'
import { fetchMemberNames } from '../../lib/memberNames'
import React, { useCallback, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { theme } from '../../lib/theme'
import { useTeam } from '../../lib/useTeam'
import { MONO_LABEL, SANS, TAG_TEXT } from '../../lib/fonts'
import { FORMER_MEMBER } from '../../lib/formerMember'
import { BarePanel as Panel } from '../../components/ui/Panel'
import { PageContainer, Spinner } from '../../components/ui'
import { TextInput } from '../../components/ui/TextInput'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

type Flag = {
  id: string
  user_id: string | null
  category: 'self_harm' | 'harassment'
  matched_phrase: string
  snapshot: string
  source_table: string | null
  source_id: string | null
  context: Record<string, string | undefined>
  blocked: boolean
  status: 'open' | 'checked_in' | 'false_alarm'
  handled_by: string | null
  handled_at: string | null
  note: string | null
  created_at: string
}

const STATUS_LABEL: Record<Flag['status'], string> = { open: 'OPEN', checked_in: 'CHECKED IN', false_alarm: 'FALSE ALARM' }
const CATEGORY_LABEL: Record<Flag['category'], string> = { self_harm: 'SELF-HARM', harassment: 'HARASSMENT' }

// Where the text was written, as a screen to open.
function contextRoute(f: Flag): string | null {
  const c = f.context ?? {}
  if (c.channel_id) return `/channel/${c.channel_id}${f.source_id ? `?highlight=${f.source_id}` : ''}`
  if (c.meeting_id) return `/meeting/${c.meeting_id}`
  if (c.meetings_id) return `/meeting/${c.meetings_id}`
  if (c.project_id) return `/project/${c.project_id}`
  if (c.projects_id) return `/project/${c.projects_id}`
  if (c.entry_id) return `/build-log/${c.entry_id}`
  if (c.build_log_entries_id) return `/build-log/${c.build_log_entries_id}`
  if (c.path && /^\/[A-Za-z0-9/_\-[\]?=&.%]*$/.test(c.path)) return c.path
  switch (f.source_table) {
    case 'announcements': return '/chat'
    case 'scouting_entries': case 'team_strategic_notes': return '/scouting-data'
    case 'pit_scouting': case 'our_robot': return '/pit-data'
    case 'hour_adjustments': return '/hours'
    case 'profiles': return '/roster'
    case 'parent_email': case 'parent_contacts': return '/parents'
    case 'budget_categories': case 'budget_funding_categories': case 'budget_expenses': case 'budget_funding':
    case 'sub_teams': case 'sub_team_links': case 'part_requests': case 'inventory_items': return '/projects'
    case 'team_files': return '/files'
    default: return null
  }
}

function when(iso: string): string {
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function Chip({ label, onPress, testID, disabled, strong }: { label: string; onPress: () => void; testID?: string; disabled?: boolean; strong?: boolean }) {
  return (
    <Pressable
      testID={testID}
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      style={({ pressed }) => ({
        minHeight: 40, justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, backgroundColor: ((strong) ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any, borderRadius: theme.radius.control,
        borderColor: (strong ? cv('var(--border-str)', theme.colors.borderHighlight) : BUTTON_EDGE) as any,
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', theme.colors.textHi) as any }}>{label}</Text>
    </Pressable>
  )
}

function Tag({ label, danger }: { label: string; danger?: boolean }) {
  const color = danger ? cv('var(--danger)', theme.colors.danger) : cv('var(--muted)', theme.colors.textMid)
  return (
    <View style={{ borderWidth: 1, borderColor: color as any, borderRadius: theme.radius.tag, paddingHorizontal: 6, paddingVertical: 2 }}>
      <Text style={{ ...TAG_TEXT, fontWeight: '600', color: color as any }}>{label}</Text>
    </View>
  )
}

function FlagCard({ flag, names, onChanged }: { flag: Flag; names: Record<string, string>; onChanged: () => void }) {
  const [note, setNote] = useState(flag.note ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const route = contextRoute(flag)
  const sender = flag.user_id ? (names[flag.user_id] ?? FORMER_MEMBER) : FORMER_MEMBER

  async function save(status: Flag['status']) {
    setBusy(true)
    setError('')
    const { data, error: e } = await supabase.from('safety_flags')
      .update({ status, note: note.trim() || null }).eq('id', flag.id).select('id')
    setBusy(false)
    if (e || !data?.length) { setError('Could not save. Try again.'); return }
    onChanged()
  }

  const body = { fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', theme.colors.textMid) as any }
  return (
    <Panel>
      <View testID={`safety-flag-${flag.id}`} style={{ padding: 16, gap: 10 }}>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Tag label={CATEGORY_LABEL[flag.category]} danger />
          <Tag label={STATUS_LABEL[flag.status]} danger={flag.status === 'open'} />
          <Text style={body}>{when(flag.created_at)}</Text>
        </View>
        <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', theme.colors.textHi) as any }}>
          {sender}
        </Text>
        <Text style={body}>
          {flag.blocked ? 'Not sent: it was blocked as harassment.' : 'Sent and saved as normal. The writer saw a support card; it does not say anyone was told.'}
        </Text>
        <View style={{
          borderWidth: 1, borderRadius: theme.radius.panel, padding: 12,
          borderColor: cv('var(--border)', theme.colors.border) as any,
          backgroundColor: cv('var(--panel-raised)', theme.colors.surfaceAlt) as any,
        }}>
          <Text testID="safety-flag-snapshot" selectable style={{ fontFamily: SANS, fontSize: 14, lineHeight: 21, color: cv('var(--fg)', theme.colors.textHi) as any }}>
            {flag.snapshot}
          </Text>
        </View>
        <Text style={body}>Matched: “{flag.matched_phrase}”</Text>
        {!!route && (
          <View style={{ flexDirection: 'row' }}>
            <Chip testID="safety-flag-context" label="OPEN IN CONTEXT" onPress={() => router.push(route as any)} />
          </View>
        )}
        {flag.status !== 'open' && (
          <Text style={body}>
            {STATUS_LABEL[flag.status] === 'CHECKED IN' ? 'Checked in' : 'Marked a false alarm'}
            {flag.handled_by ? ` by ${names[flag.handled_by] ?? 'a safety contact'}` : ''}
            {flag.handled_at ? `, ${when(flag.handled_at)}` : ''}.
            {flag.status === 'false_alarm' ? ' It is deleted 7 days after it was marked.' : ''}
          </Text>
        )}
        {flag.status !== 'false_alarm' && (
          <>
            <TextInput
              testID="safety-flag-note"
              value={note}
              onChangeText={setNote}
              placeholder="Note (optional): what you did"
              multiline
              style={[{ minHeight: 64, textAlignVertical: 'top' as const }, IS_WEB && ({ outline: 'none' } as any)]}
            />
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {flag.status === 'open' && <Chip testID="safety-flag-checked-in" label="CHECKED IN" strong disabled={busy} onPress={() => save('checked_in')} />}
              {flag.status === 'checked_in' && <Chip testID="safety-flag-save-note" label="SAVE NOTE" strong disabled={busy || note === (flag.note ?? '')} onPress={() => save('checked_in')} />}
              <Chip testID="safety-flag-false-alarm" label="FALSE ALARM" disabled={busy} onPress={() => save('false_alarm')} />
              {busy && <Spinner size="small" />}
            </View>
          </>
        )}
        {!!error && <Text style={{ ...body, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>}
      </View>
    </Panel>
  )
}

export default function SafetyScreen() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber } = useTeam()
  const [tab, setTab] = useState<'open' | 'handled'>('open')
  const [flags, setFlags] = useState<Flag[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [isContact, setIsContact] = useState<boolean | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!currentTeamNumber) return
    setLoading(true)
    const [{ data: contact }, { data }] = await Promise.all([
      supabase.rpc('is_safety_contact', { p_team: currentTeamNumber }),
      supabase.from('safety_flags')
        .select('id, user_id, category, matched_phrase, snapshot, source_table, source_id, context, blocked, status, handled_by, handled_at, note, created_at')
        .eq('team_number', currentTeamNumber)
        .order('created_at', { ascending: false })
        .limit(200),
    ])
    const list = (data ?? []) as Flag[]
    const ids = [...new Set(list.flatMap((f) => [f.user_id, f.handled_by]).filter(Boolean) as string[])]
    const map: Record<string, string> = {}
    if (ids.length) {
      const found = await fetchMemberNames(ids)
      const people = Object.entries(found).map(([pid, n]) => ({ id: pid, display_name: n.display_name }))
      for (const p of (people ?? []) as { id: string; display_name: string | null }[]) map[p.id] = p.display_name ?? FORMER_MEMBER
    }
    setIsContact(!!contact)
    setFlags(list)
    setNames(map)
    setLoading(false)
  }, [currentTeamNumber])

  useFocusEffect(useCallback(() => { load() }, [load]))

  const shown = flags.filter((f) => (tab === 'open' ? f.status === 'open' : f.status !== 'open'))
  const body = { fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', theme.colors.textMid) as any }

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', theme.colors.bg) as any }}>
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexDirection: 'row', alignItems: 'center',
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', theme.colors.border) as any,
      }}>
        <View style={{ flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
          <PageTitle title="Safety Alerts" parent={{ label: 'Overview', href: '/home' }} />
        </View>
      </View>
      <PageContainer>
        <Panel>
          <View testID="safety-disclaimer" style={{ padding: 16, gap: 6 }}>
            <Text style={body}>
              AUTON isn't a crisis service and isn't monitored 24/7. Follow your school's own procedures. If someone may be in immediate danger, call 911.
            </Text>
            <Text style={body}>
              Alerts come from a keyword check of what members type; images and files aren't scanned. Only your team's safety contacts see this page.
            </Text>
          </View>
        </Panel>

        {isContact === false && !loading ? (
          <Panel>
            <View style={{ padding: 16 }}>
              <Text testID="safety-not-contact" style={body}>Only your team's safety contacts see safety alerts. The team admin names them in Settings.</Text>
            </View>
          </Panel>
        ) : (
          <>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start' }}>
              {(['open', 'handled'] as const).map((t) => (
                <Pressable
                  key={t}
                  testID={`safety-tab-${t}`}
                  onPress={() => setTab(t)}
                  style={({ pressed }) => ({
                    minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
                    borderColor: (tab === t ? cv('var(--border-str)', theme.colors.borderHighlight) : BUTTON_EDGE) as any,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <Text style={{
                    fontFamily: MONO_LABEL, fontSize: 11, fontWeight: tab === t ? '600' : '500', letterSpacing: 0.5,
                    color: (tab === t ? cv('var(--fg)', theme.colors.textHi) : cv('var(--muted)', theme.colors.textMid)) as any,
                  }}>
                    {t === 'open' ? `OPEN (${flags.filter((f) => f.status === 'open').length})` : 'HANDLED'}
                  </Text>
                </Pressable>
              ))}
            </View>
            {loading && flags.length === 0 ? (
              <Spinner style={{ alignSelf: 'flex-start' }} />
            ) : shown.length === 0 ? (
              <Text testID="safety-empty" style={body}>{tab === 'open' ? 'No open safety alerts.' : 'No handled alerts.'}</Text>
            ) : (
              shown.map((f) => <FlagCard key={`${f.id}-${f.status}`} flag={f} names={names} onChanged={load} />)
            )}
          </>
        )}
      </PageContainer>
    </View>
  )
}
