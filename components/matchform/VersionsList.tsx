import React from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { BUTTON_TEXT, SANS, TAG_TEXT, VALUE_TEXT } from '../../lib/fonts'
import { fieldCount } from '../../lib/matchForm'
import type { FormVersionRow } from '../../lib/useMatchForm'
import { Svg, Circle } from '../ui/svg'
import { cv } from '../../lib/cv'

// The match form's published versions, newest first (owner, 2026-11-24).
// VIEW shows a version as scouts saw it; RESTORE copies it into the draft (it
// becomes the next version only when published; published versions never
// change). With a draft open, DISCARD DRAFT goes back to the version scouts use.

const IS_WEB = Platform.OS === 'web'
const FG = theme.colors.textHi
const MUTED = theme.colors.textMid

function SmallBtn({ label, onPress, disabled, testID }: { label: string; onPress: () => void; disabled?: boolean; testID?: string }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" testID={testID}
      style={{ minHeight: 32, paddingHorizontal: 10, justifyContent: 'center', borderWidth: 1, borderRadius: theme.radius.control,
        borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL, opacity: disabled ? 0.4 : 1 }}>
      <Text style={{ ...BUTTON_TEXT, color: cv('var(--fg)', FG) as any }}>{label}</Text>
    </Pressable>
  )
}

export function formatPublished(iso: string | null): string {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export function VersionsList({ versions, hasDraft, nextVersion, canEdit, busy, names, onView, onRestore, onDiscard }: {
  versions: FormVersionRow[]
  hasDraft: boolean
  nextVersion: number
  canEdit: boolean
  busy?: boolean
  names: Record<string, string>
  onView: (v: FormVersionRow) => void
  onRestore: (v: FormVersionRow) => void
  onDiscard: () => void
}) {
  const line = (i: number) => ({ borderTopWidth: i ? 1 : 0, borderTopColor: cv('var(--border)', theme.colors.border) as any })
  return (
    <View testID="mf-versions">
      {hasDraft && canEdit && (
        <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap', paddingVertical: 12 }]}>
          <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
            <Text style={{ ...VALUE_TEXT, fontSize: 14, color: cv('var(--fg)', FG) as any }}>Version {nextVersion}</Text>
            <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>Draft, not published. Scouts don't see it yet.</Text>
          </View>
          <Text style={{ ...TAG_TEXT, color: cv('var(--muted)', MUTED) as any }}>DRAFT</Text>
          {versions.length > 0 && <SmallBtn label="DISCARD DRAFT" disabled={busy} onPress={onDiscard} testID="mf-discard" />}
        </View>
      )}
      {versions.length === 0 && (
        <Text style={{ fontFamily: SANS, fontSize: 13, paddingVertical: 12, color: cv('var(--muted)', MUTED) as any }}>No version published yet.</Text>
      )}
      {versions.map((v, i) => {
        const n = fieldCount(v.fields)
        const who = v.published_by ? names[v.published_by] : null
        return (
          <View key={v.id} testID={`mf-version-${v.version}`}
            style={[{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap', paddingVertical: 12 }, line(i + (hasDraft && canEdit ? 1 : 0))]}>
            <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
              <Text style={{ ...VALUE_TEXT, fontSize: 14, color: cv('var(--fg)', FG) as any }}>Version {v.version}</Text>
              <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>
                {[`Published ${formatPublished(v.published_at)}`, who, `${n} ${n === 1 ? 'field' : 'fields'}`].filter(Boolean).join(' · ')}
              </Text>
            </View>
            {i === 0 && <Text style={{ ...TAG_TEXT, color: cv('var(--fg)', FG) as any }}>IN USE</Text>}
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <SmallBtn label="VIEW" onPress={() => onView(v)} />
              {canEdit && i > 0 && <SmallBtn label="RESTORE" disabled={busy} onPress={() => onRestore(v)} testID={`mf-restore-${v.version}`} />}
            </View>
          </View>
        )
      })}
    </View>
  )
}

/** Six dots: the drag handle's mark. */
export function GripIcon({ color }: { color: string }) {
  return (
    <Svg width={10} height={16} viewBox="0 0 10 16">
      {[2, 8].flatMap((x) => [2, 8, 14].map((y) => <Circle key={`${x}-${y}`} cx={x} cy={y} r={1.5} fill={color} />))}
    </Svg>
  )
}

