import React, { useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { BUTTON_TEXT, SANS } from '../../lib/fonts'
import { SectionLabel } from '../ui'
import { lastScannedUpload, useUploadQueue } from '../../lib/offline/queue'

// The scouting lead's side of the QR hand-off on the Scout page (owner,
// 2026-12-08): what it is for, SCAN CODES, and how many scanned entries are on
// this phone and whether they have uploaded.

export function scannedStatusText(waiting: number, last: { uploaded: number; already: number; at: number } | null): string | null {
  // While any wait, the queue box above says "Scanned from scouts · N".
  return waiting === 0 && last ? `Uploaded · ${last.uploaded + last.already} scanned` : null
}

export function ScanCodesPanel({ userId, onScan }: { userId: string; onScan: () => void }) {
  const { items } = useUploadQueue(userId)
  const scanned = items.filter((e) => e.kind === 'import')
  const [last, setLast] = useState(() => lastScannedUpload(userId))
  // The record changes when an upload finishes, which also changes the queue.
  useEffect(() => { setLast(lastScannedUpload(userId)) }, [userId, items])
  const status = scannedStatusText(scanned.length, last)

  return (
    <View testID="scan-codes-panel">
      <SectionLabel style={{ marginBottom: theme.space.s8 }}>Collect Entries by QR</SectionLabel>
      <View style={{ padding: 12, gap: 8, borderWidth: 1, borderRadius: theme.radius.panel,
        borderColor: cv('var(--border)', theme.colors.border) as any, backgroundColor: cv('var(--panel)', theme.colors.surface) as any }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', theme.colors.textMid) as any, flex: 1, minWidth: 0 }}>
            Scan a scout&rsquo;s codes; they upload from here, credited to that scout.
          </Text>
          <Pressable testID="scan-codes" onPress={onScan} accessibilityRole="button"
            style={{ minHeight: 36, paddingHorizontal: 14, justifyContent: 'center', borderWidth: 1, borderColor: BUTTON_EDGE, borderRadius: theme.radius.control, backgroundColor: BUTTON_FILL }}>
            <Text style={{ ...BUTTON_TEXT, color: cv('var(--fg)', theme.colors.textHi) as any }}>SCAN CODES</Text>
          </Pressable>
        </View>
        {!!status && <Text testID="scanned-status" style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', theme.colors.textMid) as any }}>{status}</Text>}
      </View>
    </View>
  )
}
