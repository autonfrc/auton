// Roster's "Waiting to Confirm" (owner, 2026-12-08): people who signed up with
// this team's student or mentor code but have not entered the code we emailed
// them, for the team admin and mentors only. The list comes from
// team_unconfirmed_signups() (migration 187), which returns rows only to an
// adult of the team. The email is what the person typed and is marked
// UNVERIFIED. Never remembered: plain state, loaded live on every visit.
import React, { useCallback, useState } from 'react'
import { Text, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { cv } from '../../lib/cv'
import { theme } from '../../lib/theme'
import { SANS, TAG_TEXT, VALUE_TEXT } from '../../lib/fonts'
import { DataTable, SectionLabel } from '../ui'
import type { DataColumn } from '../ui'

const FG = '#E3E5E6'
const MUTED = '#9A9EA3'
const BORDER = '#2C2E31'

type Row = {
  user_id: string
  first_name: string | null
  last_name: string | null
  display_name: string | null
  email: string
  role: 'student' | 'mentor'
  signed_up_at: string
  code_status: 'sent' | 'delivered' | 'delayed' | 'bounced' | 'suppressed'
}

export function nameOf(r: Pick<Row, 'first_name' | 'last_name' | 'display_name'>): string {
  const full = [r.first_name, r.last_name].map((x) => (x ?? '').trim()).filter(Boolean).join(' ')
  return full || (r.display_name ?? '').trim() || 'No name given'
}

// Neutral tags with a short reason; no red or amber per row (owner, 2026-12-10).
export function codeLabel(s: Row['code_status']): { text: string; reason: string | null } {
  switch (s) {
    case 'bounced': case 'suppressed': return { text: 'BOUNCED', reason: 'Address may be wrong' }
    case 'delayed': return { text: 'DELAYED', reason: 'Still trying' }
    case 'delivered': return { text: 'DELIVERED', reason: null }
    default: return { text: 'SENT', reason: null }
  }
}

function Tag({ text, tone = 'muted' }: { text: string; tone?: 'fg' | 'muted' }) {
  const color = tone === 'fg' ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)
  return (
    <View style={{ paddingVertical: 2, paddingHorizontal: 7, borderWidth: 1, borderRadius: theme.radius.tag, flexShrink: 0,
      borderColor: cv('var(--border)', BORDER) as any }}>
      <Text numberOfLines={1} style={{ ...TAG_TEXT, color: color as any }}>{text}</Text>
    </View>
  )
}

function day(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase()
}

export function WaitingToConfirm({ teamNumber, show }: { teamNumber: number | null; show: boolean }) {
  const [rows, setRows] = useState<Row[]>([])

  const load = useCallback(async () => {
    if (!show || !teamNumber) { setRows([]); return }
    const { data, error } = await supabase.rpc('team_unconfirmed_signups', { p_team: teamNumber })
    if (!error) setRows((data ?? []) as Row[])
  }, [show, teamNumber])
  useFocusEffect(useCallback(() => { load() }, [load]))

  if (!show || rows.length === 0) return null

  const columns: DataColumn<Row>[] = [
    { key: 'name', label: 'NAME', track: 'minmax(180px, 1fr)', phone: 'title',
      render: (r) => <Text numberOfLines={2} style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{nameOf(r)}</Text> },
    { key: 'role', label: 'ROLE', track: '110px', phone: 'badge',
      render: (r) => <Tag text={r.role === 'mentor' ? 'MENTOR' : 'STUDENT'} tone="fg" /> },
    { key: 'email', label: 'EMAIL', track: 'minmax(240px, 1.4fr)', wrap: true, phoneLabel: '',
      render: (r) => (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <Text selectable style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any, flexShrink: 1 }}>{r.email}</Text>
          <Tag text="UNVERIFIED" />
        </View>
      ) },
    { key: 'signed', label: 'SIGNED UP', track: '110px', phoneLabel: 'SIGNED UP',
      render: (r) => <Text style={{ ...VALUE_TEXT, fontSize: 12, color: cv('var(--muted)', MUTED) as any }}>{day(r.signed_up_at)}</Text> },
    { key: 'code', label: 'CODE EMAIL', track: '130px', phoneLabel: 'CODE EMAIL',
      render: (r) => { const c = codeLabel(r.code_status); return (
        <View style={{ gap: 3, alignItems: 'flex-start' }}>
          <Tag text={c.text} />
          {!!c.reason && <Text style={{ fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any }}>{c.reason}</Text>}
        </View>
      ) } },
  ]

  return (
    <View testID="roster-waiting">
      <SectionLabel>{`Waiting to Confirm · ${rows.length}`}</SectionLabel>
      <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any, marginBottom: 8 }}>
        They signed up with your team's code but haven't entered the code we emailed them, so their email isn't verified. If it bounced, ask them to sign in and correct it. Sign-ups never confirmed are deleted after 30 days. Only the team admin and mentors see this.
      </Text>
      <DataTable columns={columns} rows={rows} rowKey={(r) => r.user_id} />
    </View>
  )
}
