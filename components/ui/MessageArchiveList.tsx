// The archive of unsent and edited chat messages (migration 192): the team admin (Settings >
// Team Data) and the team's auditors (/audit). Loaded on request only, never
// remembered (plain state), and every load is audit-logged by the server.
import React, { useState } from 'react'
import { Text, View } from 'react-native'
import { MONO_LABEL, SANS } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'
import { listArchive, type ArchivedMessage } from '../../lib/auditors'
import { fetchMemberNames } from '../../lib/memberNames'
import { FORMER_MEMBER } from '../../lib/formerMember'
import { SettingsChip } from './SettingsRow'
import { openExternal } from './ExternalLink'

const meta = { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--muted)', theme.colors.textMid) as any }
const bodyText = { fontFamily: SANS, fontSize: 15, lineHeight: 22, color: cv('var(--fg)', theme.colors.textHi) as any }
const note = { fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', theme.colors.textMid) as any }

const KIND_LABEL: Record<ArchivedMessage['kind'], { row: string; when: string }> = {
  edited: { row: 'BEFORE EDIT', when: 'EDITED' },
  unsent: { row: 'UNSENT', when: 'UNSENT' },
  file_removed: { row: 'FILE REMOVED', when: 'REMOVED' },
  channel_deleted: { row: 'CHANNEL DELETED', when: 'DELETED' },
}

function fileSize(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function when(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export function MessageArchiveList({ teamNumber, testID }: { teamNumber: number; testID?: string }) {
  const [rows, setRows] = useState<ArchivedMessage[] | null>(null)
  const [names, setNames] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')

  async function load(next: boolean) {
    setBusy(true)
    setError('')
    try {
      const before = next && rows && rows.length ? rows[rows.length - 1] : null
      const page = await listArchive(teamNumber, before, 50)
      const ids = page.map((r) => r.author_id).filter((x): x is string => !!x && !(x in names))
      const found = ids.length ? await fetchMemberNames(ids) : {}
      setNames((n) => {
        const out = { ...n }
        for (const [id, v] of Object.entries(found)) out[id] = v.display_name ?? FORMER_MEMBER
        return out
      })
      setRows((r) => (next && r ? [...r, ...page] : page))
      setMore(page.length === 50)
    } catch (e) {
      setError(String(e).replace('Error: ', ''))
    }
    setBusy(false)
  }

  if (rows === null) {
    return (
      <View testID={testID} style={{ gap: 10 }}>
        <Text style={note}>Unsent messages, the earlier text of edited messages, and files deleted from chat are kept for one year, then deleted. Opening the list is recorded in the team's audit log. File links last 15 minutes; open the list again for new ones.</Text>
        <SettingsChip testID={testID ? `${testID}-show` : undefined} label="SHOW ARCHIVE" busy={busy} onPress={() => load(false)} />
        {!!error && <Text style={[note, { color: cv('var(--danger)', theme.colors.danger) as any }]}>{error}</Text>}
      </View>
    )
  }

  return (
    <View testID={testID} style={{ gap: 12 }}>
      {rows.length === 0 && <Text style={note}>Nothing archived yet.</Text>}
      {rows.map((r) => (
        <View key={r.id} testID="archive-row" style={{ gap: 4, paddingBottom: 12, borderBottomWidth: 1, borderColor: cv('var(--border)', theme.colors.border) as any }}>
          <Text style={meta}>
            {`${KIND_LABEL[r.kind].row} · #${(r.channel_name ?? 'DELETED CHANNEL').toUpperCase()} · ${r.kind === 'file_removed' ? 'POSTED BY ' : ''}${(r.author_id ? names[r.author_id] ?? FORMER_MEMBER : FORMER_MEMBER).toUpperCase()}`}
          </Text>
          {!!r.body && <Text style={bodyText}>{r.body}</Text>}
          {!!r.attachment && (
            <View testID="archive-file" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Text style={note} numberOfLines={1}>{r.attachment.name ?? 'File'}{r.attachment.size ? ` · ${fileSize(r.attachment.size)}` : ''}</Text>
              {r.attachment.url
                ? <SettingsChip testID="archive-file-open" label="DOWNLOAD FILE" onPress={() => openExternal(r.attachment!.url!)} />
                : <Text style={note}>{r.attachment.name ? "Couldn't make a link. Open the list again." : 'The file is no longer on record.'}</Text>}
            </View>
          )}
          <Text style={meta}>{`SENT ${when(r.sent_at).toUpperCase()} · ${KIND_LABEL[r.kind].when} ${when(r.archived_at).toUpperCase()}`}</Text>
        </View>
      ))}
      {!!error && <Text style={[note, { color: cv('var(--danger)', theme.colors.danger) as any }]}>{error}</Text>}
      {more && <SettingsChip label="LOAD MORE" busy={busy} onPress={() => load(true)} />}
    </View>
  )
}
