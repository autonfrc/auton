import React, { useEffect, useState } from 'react'
import { Platform, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { MONO_LABEL } from '../../lib/fonts'
import { keep, offlineKey, recall } from '../../lib/offline/store'
import { isKnownOffline, onOfflineChange } from '../../lib/offline/network'
import { offlineCapable } from '../../lib/offline/registerServiceWorker'
import { OFFLINE_SCOUTING_VISIBLE } from '../../lib/flags'
import { cv } from '../../lib/cv'

// "Ready for offline" on the Scout page (offline scouting phase 1, owner
// 2026-11-24; docs/plans/offline-scouting.md section 1). Online, once the
// scouting data has loaded, it records the time on this device and says the
// page will open with no signal. Offline, it says it is showing what this
// device kept, and from when. Browsers without a service worker (or any host
// but the app's own) are told offline isn't available here. Native (#21): always
// capable; readiness is the kept data.

const IS_WEB = Platform.OS === 'web'

function time(at: number): string {
  return new Date(at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}

export function OfflineReadyLine({ userId, team, offline: loadedOffline, loaded }: { userId: string | null; team: number | null; offline: boolean; loaded: boolean }) {
  const [at, setAt] = useState<number | null>(null)
  // `loadedOffline` is the last membership load, which can be from before the signal was
  // lost: with no connection now, nothing was updated now (Test Lab, 2026-12-01).
  const [noSignal, setNoSignal] = useState(false)
  useEffect(() => { setNoSignal(isKnownOffline()); return onOfflineChange(setNoSignal) }, [])
  const offline = loadedOffline || noSignal
  const [capable, setCapable] = useState<boolean | null>(null)
  // Native: the app's code is on the device, so only the kept data matters.
  useEffect(() => { setCapable(IS_WEB ? offlineCapable() : true) }, [])
  useEffect(() => {
    if (!userId || !team || !loaded) return
    const key = offlineKey(userId, team, 'ready_at')
    if (loadedOffline || isKnownOffline()) { recall<number>(key).then((k) => setAt(k?.v ?? null)); return }
    const now = Date.now()
    void keep(key, now)
    setAt(now)
  }, [userId, team, loadedOffline, loaded])

  // Hidden until the phase 2 upload queue ships (lib/flags.ts).
  if (!OFFLINE_SCOUTING_VISIBLE || capable === null || !loaded) return null
  const text = offline
    ? `OFFLINE${at ? ` · DATA FROM ${time(at).toUpperCase()}` : ''}`
    : capable ? 'READY FOR OFFLINE' : 'OFFLINE USE ISN’T AVAILABLE IN THIS BROWSER'
  return (
    <View testID="offline-ready" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4, marginBottom: theme.space.s12 }}>
      {/* Blue = good to go (owner, 2026-12-08: no green or orange here). */}
      <View style={{ width: 8, height: 8, borderRadius: theme.radius.full, backgroundColor: cv(!offline && capable ? 'var(--live)' : 'var(--text-low)', !offline && capable ? theme.colors.info : theme.colors.textLow) as any }} />
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', theme.colors.textMid) as any, flexShrink: 1 }}>{text}</Text>
    </View>
  )
}
