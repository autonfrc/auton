import React, { useRef, useState } from 'react'
import { Platform, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { MONO_LABEL, SANS } from '../../lib/fonts'
import { ModalSheet } from '../ui/ModalSheet'
import { ModalBtn } from '../ui/ModalBtn'
import { QrCollector } from '../../lib/offline/qr'
import { enqueue, uploadQueue, type QueuedEntry } from '../../lib/offline/queue'
import { mayKeepFor } from '../../lib/offline/owner'
import { QrScanner } from './QrScanner'
import { cv } from '../../lib/cv'

// A scouting lead (team adult, or a student lead with Projects & Scouting)
// scans a scout's QR codes when neither phone has signal. The entries go into
// the lead's own queue as "scanned" and upload with the lead's next upload
// through import_scouting_entries (migration 185), which checks the lead's
// permission, keeps the scout as the author and skips anything already stored.
// The server is the authority; this phone only carries them.

const IS_WEB = Platform.OS === 'web'

export function ScanCodesDialog({ visible, onClose, userId, team }: { visible: boolean; onClose: () => void; userId: string; team: number }) {
  const collector = useRef(new QrCollector())
  const [progress, setProgress] = useState<{ have: number; of: number } | null>(null)
  const [log, setLog] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

  const onCode = async (text: string) => {
    setError(null)
    const p = collector.current.add(text)
    if (!p) { setError('That isn’t an AUTON scouting code.'); return }
    setProgress({ have: p.have, of: p.of })
    if (p.have < p.of) return
    try {
      const { team: t, entries } = await collector.current.entries(p.set)
      if (t !== team) { setError('These entries are from another team.'); return }
      // One scout per set: a scout shows only their own entries.
      if (new Set(entries.map((e) => e.scout_id)).size > 1) { setError('These codes mix more than one scout. Ask each scout to show their own.'); return }
      if (entries.some((e) => !e.sig)) { setError('Some of these entries are not signed by the scout\u2019s phone. They upload from the scout\u2019s own phone instead.'); return }
      const now = Date.now()
      for (const e of entries) {
        const q: QueuedEntry = { ...e, user_id: userId, kind: 'import', saved_at: now, status: 'waiting' }
        if (!(await enqueue(q))) { setError(mayKeepFor(userId) ? 'Not saved: this device’s storage isn’t answering. Scan the codes once more.' : 'Not saved. Sign in again on this device and scan the codes once more.'); return }
      }
      const matches = entries.map((e) => `Team ${e.target_team} · ${e.match_key.replace(/^.*_qm/, 'Match ')}`).join(', ')
      setLog((l) => [`${entries.length} ${entries.length === 1 ? 'entry' : 'entries'} added (${p.of} ${p.of === 1 ? 'code' : 'codes'}): ${matches}`, ...l])
      setProgress(null)
      void uploadQueue()
    } catch {
      setError('Those codes could not be read. Ask the scout to show them again.')
    }
  }

  return (
    <ModalSheet visible={visible} onClose={onClose} title="Scan Scouts' Codes" closeButton
      footer={<ModalBtn label="DONE" onPress={onClose} />}>
      <View style={{ gap: 12 }} testID="scan-dialog">
        <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, alignSelf: 'stretch', color: cv('var(--fg)', theme.colors.textHi) as any }}>Scan the code the scout shows with SHOW AS QR.</Text>
        <QrScanner onCode={onCode} />
        {!!progress && progress.have < progress.of && (
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', theme.colors.textMid) as any, textAlign: 'center' }}>
            CODE {progress.have} OF {progress.of} READ · SCAN THE NEXT ONE
          </Text>
        )}
        {!!error && <Text style={{ fontFamily: SANS, fontSize: 13, color: theme.colors.danger, textAlign: 'center' }}>{error}</Text>}
        {log.map((l, i) => (
          <Text key={i} testID={i === 0 ? 'scan-result' : undefined} style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--fg)', theme.colors.textHi) as any }}>✓ {l}</Text>
        ))}
      </View>
    </ModalSheet>
  )
}
