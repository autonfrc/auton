import React, { useRef, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { BUTTON_TEXT, CAPS_LABEL, MONO_LABEL, SANS, TAG_TEXT, VALUE_TEXT } from '../../lib/fonts'
import { ModalSheet } from '../ui/ModalSheet'
import { ModalBtn } from '../ui/ModalBtn'
import { removeQueued, uploadQueue, useUploadQueue, type QueuedEntry } from '../../lib/offline/queue'
import { encodeEntries } from '../../lib/offline/qr'
import { QrCodeView } from './QrCodeView'
import { SectionLabel } from '../ui'
import { cv } from '../../lib/cv'

// The Scout page's "Waiting to Upload" section (offline scouting, phase 2):
// every entry saved on this phone that isn't on the server yet, UPLOAD NOW,
// and SHOW AS QR for handing them to a scouting lead when there is no signal
// anywhere. Entries the server turned down stay listed with the reason and a
// DELETE, so nothing disappears unseen.

const IS_WEB = Platform.OS === 'web'
const FG = theme.colors.textHi
const MUTED = theme.colors.textMid

function Btn({ label, onPress, disabled, testID }: { label: string; onPress: () => void; disabled?: boolean; testID?: string }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" testID={testID}
      style={{ minHeight: 32, paddingHorizontal: 12, justifyContent: 'center', borderWidth: 1, borderColor: BUTTON_EDGE, borderRadius: theme.radius.control, backgroundColor: BUTTON_FILL, opacity: disabled ? 0.4 : 1 }}>
      <Text style={{ ...BUTTON_TEXT, color: cv('var(--fg)', FG) as any }}>{label}</Text>
    </Pressable>
  )
}

const matchLabel = (k: string) => { const m = /_(qm|sf|f)(\d+)(?:m(\d+))?$/.exec(k); return m ? `Match ${m[2]}` : k.startsWith('free_') ? 'Free scout' : k }
const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

export function WaitingToUpload({ userId, team, canUpload }: { userId: string | null; team: number | null; canUpload: boolean }) {
  const { items, waiting } = useUploadQueue(userId)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [qr, setQr] = useState<string[] | null>(null)
  const [page, setPage] = useState(0)
  // Entries that were waiting and have left the queue were uploaded (only a
  // refused entry has DELETE).
  const seen = useRef(new Set<string>())
  const here = new Set(items.map((e) => e.client_id))
  items.forEach((e) => { if (e.kind === 'own' && e.status === 'waiting') seen.current.add(e.client_id) })
  const uploaded = [...seen.current].filter((id) => !here.has(id)).length
  if (!userId || (items.length === 0 && uploaded === 0)) return null

  // Only entries signed by this phone's key can go to a lead (lib/offline/signing.ts).
  const mine = items.filter((e) => e.kind === 'own' && e.status === 'waiting' && !!e.sig)
  const scannedWaiting = items.filter((e) => e.kind === 'import' && e.status === 'waiting').length
  const saved = items.filter((e) => e.kind === 'own' && e.status === 'waiting').length
  const refused = items.filter((e) => e.status !== 'waiting').length
  const unsigned = items.filter((e) => e.kind === 'own' && e.status === 'waiting' && !e.sig).length
  const upload = async () => {
    setBusy(true); setMsg(null)
    const r = await uploadQueue(true)
    setBusy(false)
    setMsg(r.offline ? 'No connection.' : null)
  }
  const showQr = async () => {
    if (!team || !mine.length) return
    setPage(0); setQr(await encodeEntries(mine, team))
  }

  const waitingAll = saved + scannedWaiting
  const own = items.filter((e) => e.kind === 'own')
  const scanned = items.filter((e) => e.kind === 'import')
  // One summary line; red only for refused uploads, once, as a count (owner, 2026-12-10).
  const parts = [waitingAll > 0 ? `${waitingAll} waiting` : null, uploaded > 0 ? `${uploaded} uploaded` : null].filter(Boolean).join(' · ')
  const muted = cv('var(--muted)', MUTED) as any
  const group = (label: string, list: QueuedEntry[]) => list.length > 0 && (
    <View>
      {scanned.length > 0 && <Text style={{ ...CAPS_LABEL, color: muted, paddingTop: 8, paddingBottom: 2 }}>{label}</Text>}
      {list.map((e, i) => <QueueRow key={e.client_id} e={e} first={i === 0} onDelete={() => removeQueued(userId, [e.client_id])} />)}
    </View>
  )

  return (
    <View testID="waiting-to-upload">
      <SectionLabel style={{ marginBottom: theme.space.s8 }}>Waiting to Upload</SectionLabel>
      <View style={{ gap: 8, padding: 12, borderWidth: 1, borderRadius: theme.radius.panel,
        borderColor: cv('var(--border)', theme.colors.border) as any, backgroundColor: cv('var(--panel)', theme.colors.surface) as any }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text testID="queue-summary" style={{ fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', FG) as any, flexBasis: '100%' as any }}>
            {parts}
            {refused > 0 && <Text style={{ color: cv('var(--danger)', theme.colors.danger) as any }}>{parts ? ' · ' : ''}{refused} refused</Text>}
          </Text>
          {items.length > 0 && <>
            <Btn label={busy ? 'UPLOADING…' : 'UPLOAD NOW'} onPress={upload} disabled={busy || !canUpload || waiting === 0} testID="upload-now" />
            <Btn label="SHOW AS QR" onPress={showQr} disabled={!mine.length} testID="show-qr" />
          </>}
        </View>
        {/* One line each (owner, 2026-12-10). */}
        {!canUpload && <Text testID="offline-note" style={{ fontFamily: SANS, fontSize: 13, color: muted }}>They upload once you have signal.</Text>}
        {canUpload && mine.length > 0 && <Text testID="qr-explainer" style={{ fontFamily: SANS, fontSize: 13, color: muted }}>No signal? Show your lead the QR code.</Text>}
        {unsigned > 0 && <Text style={{ fontFamily: SANS, fontSize: 13, color: muted }}>{unsigned} can&rsquo;t go by QR and {unsigned === 1 ? 'uploads' : 'upload'} from this phone.</Text>}
        {!!msg && <Text style={{ fontFamily: SANS, fontSize: 13, color: muted }}>{msg}</Text>}
        {group('My entries', own)}
        {group('Scanned from scouts', scanned)}
      </View>

      <ModalSheet visible={!!qr} onClose={() => setQr(null)} title="Show to Your Scouting Lead" closeButton
        footer={qr && qr.length > 1 ? <>
          <ModalBtn label="‹ PREVIOUS" variant="secondary" disabled={page === 0} onPress={() => setPage((p) => p - 1)} />
          <ModalBtn label="NEXT ›" disabled={page >= qr.length - 1} onPress={() => setPage((p) => p + 1)} />
        </> : undefined}>
        {!!qr && (
          <View style={{ alignItems: 'center', gap: 12 }} testID="qr-dialog">
            <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, alignSelf: 'stretch', color: cv('var(--fg)', FG) as any }}>
              Your scouting lead scans {qr.length === 1 ? 'this' : 'each code'} with SCAN CODES ({mine.length} {mine.length === 1 ? 'entry' : 'entries'}).
            </Text>
            <QrCodeView text={qr[page]} size={300} />
            {qr.length > 1 && <Text testID="qr-page" style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>CODE {page + 1} OF {qr.length}</Text>}
            {IS_WEB && React.createElement('span', { 'data-testid': 'qr-text', 'data-text': qr[page], style: { display: 'none' } })}
          </View>
        )}
      </ModalSheet>
    </View>
  )
}

// A row: team and match, the time it was saved. A refused entry adds a neutral
// tag with a short reason and DELETE; the red count is the summary line's alone.
function QueueRow({ e, first, onDelete }: { e: QueuedEntry; first: boolean; onDelete: () => void }) {
  const muted = cv('var(--muted)', MUTED) as any
  const refused = e.status !== 'waiting'
  // Line 1: team and match, the time. A refused entry adds line 2 (a neutral
  // tag and a short reason) and DELETE on the right of both (owner, 2026-12-10).
  return (
    <View testID={refused ? 'queue-row-refused' : 'queue-row'} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderTopColor: cv('var(--border)', theme.colors.border) as any }}>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any, flex: 1, minWidth: 0 }} numberOfLines={1}>
            Team {e.target_team} · {matchLabel(e.match_key)}
          </Text>
          <Text style={{ ...VALUE_TEXT, fontSize: 12, color: muted }}>{time(e.saved_at)}</Text>
        </View>
        {refused && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ borderWidth: 1, borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any, borderRadius: theme.radius.tag, paddingHorizontal: 5, paddingVertical: 1, flexShrink: 0 }}>
              <Text style={{ ...TAG_TEXT, color: muted }}>{e.status === 'conflict' ? 'ALREADY SENT' : 'NOT ACCEPTED'}</Text>
            </View>
            <Text style={{ fontFamily: SANS, fontSize: 12, lineHeight: 16, color: muted, flex: 1, minWidth: 0 }}>
              {e.status === 'conflict' ? 'This match is on file.' : 'The server refused it.'}
            </Text>
          </View>
        )}
      </View>
      {refused && <Btn label="DELETE" onPress={onDelete} />}
    </View>
  )
}
