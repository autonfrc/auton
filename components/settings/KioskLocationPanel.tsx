// Settings > Hours & Attendance > Location at Kiosks (migration 206, owner
// 2026-12-16; team admin only). "Set by the kiosk" (default): every sign-in at
// a kiosk takes the location it was started with. "Student picks when signing
// in": after the PIN the student picks one of the team's locations. Meeting and
// open kiosks alike; clocking in on a phone always picks. The server enforces it.
import { useState } from 'react'
import { Text, View } from 'react-native'
import { cv } from '../../lib/cv'
import { SANS } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { saveKioskLocationPick, useKioskLocationPick } from '../../lib/locations'
import { Panel } from '../ui/Panel'
import { PickChip } from '../ui/PickChip'

const MUTED = theme.colors.textMid

export function KioskLocationPanel({ teamNumber }: { teamNumber: number }) {
  const { pick, loaded, reload } = useKioskLocationPick(teamNumber)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const choose = async (on: boolean) => {
    if (busy || !loaded || on === pick) return
    setBusy(true); setError('')
    const e = await saveKioskLocationPick(teamNumber, on)
    setBusy(false)
    if (e) setError(e)
    else void reload()
  }

  return (
    <Panel label="Location at Kiosks">
      <View style={{ gap: 12 }} testID="kiosk-location-setting">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, opacity: loaded ? 1 : 0.5 }}>
          <PickChip label="Set by the kiosk" active={loaded && !pick} onPress={() => void choose(false)} testID="kiosk-location-kiosk" />
          <PickChip label="Student picks when signing in" active={loaded && pick} onPress={() => void choose(true)} testID="kiosk-location-student" />
        </View>
        <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
          {pick
            ? 'After entering their PIN, each student picks one of the team’s locations. Kiosks start without a location. Applies to meeting and open kiosks.'
            : 'Every sign-in at a kiosk takes the location the kiosk was started with. Applies to meeting and open kiosks.'}
          {' Students clocking in on their own phone always pick.'}
        </Text>
        {!!error && (
          <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
        )}
      </View>
    </Panel>
  )
}
