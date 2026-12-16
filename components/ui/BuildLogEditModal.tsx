import { useState } from 'react'
import { TextInput, View } from 'react-native'
import { supabase } from '../../lib/supabase'
import { theme } from '../../lib/theme'
import { guardContent, guardContentError } from '../../lib/contentGuard'
import { composeBuildLogBody, parseBuildLogBody } from '../../lib/buildLogBody'
import type { BuildLogEntry } from '../../lib/useBuildLog'
import { ModalSheet } from './ModalSheet'
import { ModalBtn } from './ModalBtn'
import { FieldLabel } from './FieldLabel'
import { INPUT_BASE } from './inputStyles'

const multilineStyle = { minHeight: 96 } as const

// Edit a build log entry. Mounted only while open, so the fields seed from the
// entry on mount. Same permission gate as delete (RLS, migration 139): the author,
// or a lead or mentor_admin. A save that matches no row is reported, not treated
// as success.
export function BuildLogEditModal({ entry, onClose, onSaved }: {
  entry: BuildLogEntry
  onClose: () => void
  onSaved: () => void
}) {
  const seed = parseBuildLogBody(entry.body ?? '')
  const [title, setTitle]         = useState(entry.title)
  const [done, setDone]           = useState(seed.done)
  const [leftOff, setLeftOff]     = useState(seed.leftOff)
  const [blocking, setBlocking]   = useState(seed.blocking)
  const [saving, setSaving]       = useState(false)
  const [error, setError]         = useState<string | null>(null)

  async function save() {
    if (saving) return
    const trimmed = title.trim()
    if (!trimmed) { setError('Title is required.'); return }
    if (!done.trim()) { setError('What got done is required.'); return }
    if (!(await guardContent(trimmed, done, leftOff, blocking))) return
    setSaving(true)
    setError(null)
    const { data, error: updErr } = await supabase
      .from('build_log_entries')
      .update({ title: trimmed, body: composeBuildLogBody({ done, leftOff, blocking }) })
      .eq('id', entry.id)
      .select('id')
    setSaving(false)
    if (updErr) { setError(guardContentError(updErr) ? null : updErr.message); return }
    if (!data || data.length === 0) { setError('You do not have permission to edit this entry.'); return }
    onSaved()
  }

  return (
    <ModalSheet
      visible
      onClose={onClose}
      busy={saving}
      title="Edit Build Log Entry"
      error={error}
      footer={(
        <>
          <ModalBtn label="CANCEL" variant="secondary" onPress={onClose} disabled={saving} />
          <ModalBtn label="SAVE" onPress={save} disabled={saving} loading={saving} />
        </>
      )}
    >
      <FieldLabel>Title *</FieldLabel>
      <TextInput style={[INPUT_BASE, { height: 44 }]} value={title} onChangeText={setTitle} maxLength={200} />

      <FieldLabel topMargin>What got done *</FieldLabel>
      <TextInput style={[INPUT_BASE, multilineStyle]} value={done} onChangeText={setDone} multiline maxLength={5000} textAlignVertical="top" />

      <FieldLabel topMargin>What still needs to be done (optional)</FieldLabel>
      <TextInput style={[INPUT_BASE, multilineStyle]} value={leftOff} onChangeText={setLeftOff} multiline maxLength={2000} textAlignVertical="top" />

      <FieldLabel topMargin>What challenges were encountered (optional)</FieldLabel>
      <TextInput style={[INPUT_BASE, multilineStyle]} value={blocking} onChangeText={setBlocking} multiline maxLength={2000} textAlignVertical="top" />
    </ModalSheet>
  )
}
