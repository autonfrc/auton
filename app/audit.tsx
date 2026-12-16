// /audit (migration 192): the read-only view for a team's auditor.
//
// An auditor is not a team member, so this page lives outside the app shell (no
// team nav, like /kiosk). It shows exactly what the database lets an auditor
// read: the team's chat channels and their messages, announcements, chat
// attachments, and the archive of unsent and edited messages. Nothing can be posted. Live
// updates are not pushed to auditors (the realtime topics are members-only);
// REFRESH reloads. Nothing is remembered between visits (plain state).
import React, { useCallback, useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { router } from 'expo-router'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/AuthContext'
import { MONO_LABEL, SANS } from '../lib/fonts'
import { theme } from '../lib/theme'
import { cv } from '../lib/cv'
import { H1 } from '../lib/a11y'
import { PAGE_TITLE } from '../lib/pageHeader'
import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../lib/buttonStyles'
import { useSsrSafeWindowDimensions } from '../lib/useHydrated'
import { myAuditorTeam } from '../lib/auditors'
import { fetchMemberNames } from '../lib/memberNames'
import { FORMER_MEMBER } from '../lib/formerMember'
import { deviceSignOut } from '../lib/deviceSignOut'
import { getTeamFileLink } from '../lib/teamFiles'
import { PageContainer } from '../components/ui/PageContainer'
import { PageTitleHead } from '../components/ui/PageTitleHead'
import { BarePanel as Panel } from '../components/ui/Panel'
import { SectionLabel } from '../components/ui/SectionLabel'
import { SkeletonBar } from '../components/ui/SkeletonBar'
import { SettingsChip } from '../components/ui/SettingsRow'
import { MessageArchiveList } from '../components/ui/MessageArchiveList'
import { openExternal } from '../components/ui/ExternalLink'

type Channel = { id: string; name: string; channel_type: string }
type Msg = { id: string; author_id: string | null; body: string | null; created_at: string; deleted: boolean; edited: boolean; attachment_id: string | null }
type FileRow = { id: string; filename: string }

const meta = { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--muted)', theme.colors.textMid) as any }
const text = { fontFamily: SANS, fontSize: 15, lineHeight: 22, color: cv('var(--fg)', theme.colors.textHi) as any }
const note = { fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', theme.colors.textMid) as any }
const PAGE = 100

function Tab({ label, active, onPress, testID }: { label: string; active: boolean; onPress: () => void; testID: string }) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => ({
        minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, borderRadius: theme.radius.control,
        borderColor: (active ? cv('var(--border-str)', theme.colors.borderHighlight) : BUTTON_EDGE) as any,
        backgroundColor: (active ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any, opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv(active ? 'var(--fg)' : 'var(--muted)', active ? theme.colors.textHi : theme.colors.textMid) as any }}>{label}</Text>
    </Pressable>
  )
}

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).toUpperCase()
}

export default function Audit() {
  const { session, loading } = useAuth()
  const { width } = useSsrSafeWindowDimensions()
  const pad = width >= 768 ? 24 : 16
  const [team, setTeam] = useState<{ team_number: number; team_name: string } | null | undefined>(undefined)
  const [tab, setTab] = useState<'chat' | 'unsent'>('chat')
  const [channels, setChannels] = useState<Channel[] | null>(null)
  const [open, setOpen] = useState<Channel | null>(null)
  const [msgs, setMsgs] = useState<Msg[] | null>(null)
  const [more, setMore] = useState(false)
  const [files, setFiles] = useState<Record<string, FileRow>>({})
  const [names, setNames] = useState<Record<string, string>>({})
  const [error, setError] = useState('')

  // Signed out: to sign-in. Not an auditor: back to the normal routing.
  useEffect(() => {
    if (loading) return
    if (!session) { router.replace('/login'); return }
    let live = true
    myAuditorTeam().then((t) => {
      if (!live) return
      setTeam(t)
      if (!t) router.replace('/entry')
    })
    return () => { live = false }
  }, [loading, session])

  const loadChannels = useCallback(async (n: number) => {
    const { data, error: e } = await supabase.from('channels').select('id, name, channel_type').eq('team_number', n).order('name')
    if (e) { setError("Couldn't load the channels."); return }
    setChannels((data ?? []) as Channel[])
  }, [])
  useEffect(() => { if (team) loadChannels(team.team_number) }, [team, loadChannels])

  async function addNames(ids: (string | null)[]) {
    const missing = ids.filter((x): x is string => !!x && !(x in names))
    if (!missing.length) return
    const found = await fetchMemberNames(missing)
    setNames((n) => {
      const out = { ...n }
      for (const id of missing) out[id] = found[id]?.display_name ?? FORMER_MEMBER
      return out
    })
  }

  async function loadMessages(ch: Channel, older: boolean) {
    if (!team) return
    setError('')
    const before = older && msgs && msgs.length ? msgs[msgs.length - 1].created_at : null
    let rows: Msg[] = []
    if (ch.channel_type === 'announcements') {
      let q = supabase.from('announcements').select('id, author_id, body, created_at').eq('team_number', team.team_number)
        .order('created_at', { ascending: false }).limit(PAGE)
      if (before) q = q.lt('created_at', before)
      const { data, error: e } = await q
      if (e) { setError("Couldn't load announcements."); return }
      rows = ((data ?? []) as { id: string; author_id: string | null; body: string; created_at: string }[])
        .map((a) => ({ ...a, deleted: false, edited: false, attachment_id: null }))
    } else {
      let q = supabase.from('messages').select('id, author_id, body, created_at, deleted, edited, attachment_id').eq('channel_id', ch.id)
        .order('created_at', { ascending: false }).limit(PAGE)
      if (before) q = q.lt('created_at', before)
      const { data, error: e } = await q
      if (e) { setError("Couldn't load messages."); return }
      rows = (data ?? []) as Msg[]
    }
    const att = rows.map((r) => r.attachment_id).filter((x): x is string => !!x && !(x in files))
    if (att.length) {
      const { data } = await supabase.from('team_files').select('id, filename').in('id', att)
      setFiles((f) => {
        const out = { ...f }
        for (const r of (data ?? []) as FileRow[]) out[r.id] = r
        return out
      })
    }
    await addNames(rows.map((r) => r.author_id))
    setMsgs((m) => (older && m ? [...m, ...rows] : rows))
    setMore(rows.length === PAGE)
  }

  async function openFile(f: FileRow) {
    try { openExternal(await getTeamFileLink(f.id)) }
    catch { setError("Couldn't open that file.") }
  }

  function choose(ch: Channel | null) {
    setOpen(ch)
    setMsgs(null)
    if (ch) loadMessages(ch, false)
  }

  const title = team ? `Team ${team.team_number} Chat` : 'Team Chat'

  return (
    <View style={{ flex: 1, backgroundColor: cv('var(--bg)', theme.colors.bg) as any }}>
      <PageTitleHead title="Auditor · AUTON" />
      <View style={{ paddingHorizontal: pad, flex: 1 }}>
        <View style={{ height: theme.layout.pageHeaderHeight, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text {...H1} numberOfLines={1} style={PAGE_TITLE as any}>{title}</Text>
          </View>
          <SettingsChip testID="audit-signout" label="SIGN OUT" onPress={async () => { await deviceSignOut(); router.replace('/login') }} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8, paddingBottom: 4 }}>
          <Tab testID="audit-tab-chat" label="CHAT" active={tab === 'chat'} onPress={() => setTab('chat')} />
          <Tab testID="audit-tab-unsent" label="ARCHIVE" active={tab === 'unsent'} onPress={() => setTab('unsent')} />
        </View>
        <PageContainer readable>
          <Panel>
            <View style={{ padding: 16 }}>
              <Text style={note}>
                {team ? `You're an auditor for ${team.team_name || `Team ${team.team_number}`}: ` : "You're an auditor: "}
                you can read the team's chat and its unsent and edited messages. You can't post, and you see nothing else. The team admin can remove you.
              </Text>
            </View>
          </Panel>

          {tab === 'unsent' && team && (
            <Panel><View style={{ padding: 20 }}><MessageArchiveList teamNumber={team.team_number} testID="audit-archive" /></View></Panel>
          )}

          {tab === 'chat' && !open && (
            <>
              <SectionLabel>Channels</SectionLabel>
              <Panel style={{ overflow: 'hidden' }}>
                {channels === null && (
                  <View style={{ padding: 20, gap: 10 }}><SkeletonBar width="60%" /><SkeletonBar width="45%" /><SkeletonBar width="52%" /></View>
                )}
                {channels?.length === 0 && <View style={{ padding: 20 }}><Text style={note}>This team has no channels.</Text></View>}
                {channels?.map((c, i) => (
                  <Pressable
                    key={c.id}
                    testID="audit-channel"
                    onPress={() => choose(c)}
                    accessibilityRole="button"
                    style={({ pressed }) => ({
                      paddingHorizontal: 20, paddingVertical: 14, borderTopWidth: i === 0 ? 0 : 1,
                      borderColor: cv('var(--border)', theme.colors.border) as any, opacity: pressed ? 0.7 : 1,
                    })}
                  >
                    <Text style={text}>{`# ${c.name}`}</Text>
                  </Pressable>
                ))}
              </Panel>
            </>
          )}

          {tab === 'chat' && !!open && (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <SettingsChip testID="audit-back" label="‹ CHANNELS" onPress={() => choose(null)} />
                <SettingsChip testID="audit-refresh" label="REFRESH" onPress={() => choose(open)} />
              </View>
              <SectionLabel>{`# ${open.name}`}</SectionLabel>
              <Panel>
                <View style={{ padding: 20, gap: 14 }}>
                  {msgs === null && <><SkeletonBar width="70%" /><SkeletonBar width="55%" /></>}
                  {msgs?.length === 0 && <Text style={note}>No messages.</Text>}
                  {msgs?.map((m) => (
                    <View key={m.id} testID="audit-message" style={{ gap: 4 }}>
                      <Text style={meta}>{`${(m.author_id ? names[m.author_id] ?? FORMER_MEMBER : FORMER_MEMBER).toUpperCase()} · ${when(m.created_at)}${m.edited ? ' · EDITED' : ''}`}</Text>
                      {m.deleted
                        ? <Text style={note}>Unsent. See the Unsent tab.</Text>
                        : !!m.body && <Text style={text}>{m.body}</Text>}
                      {!m.deleted && !!m.attachment_id && !!files[m.attachment_id] && (
                        <SettingsChip label={`OPEN ${files[m.attachment_id].filename.toUpperCase()}`} onPress={() => openFile(files[m.attachment_id!])} />
                      )}
                    </View>
                  ))}
                  {more && <SettingsChip label="OLDER MESSAGES" onPress={() => loadMessages(open, true)} />}
                </View>
              </Panel>
            </>
          )}
          {!!error && <Text style={[note, { color: cv('var(--danger)', theme.colors.danger) as any }]}>{error}</Text>}
        </PageContainer>
      </View>
    </View>
  )
}
