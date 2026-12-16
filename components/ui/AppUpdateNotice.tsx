// Shown when the server needs a newer app than this one (lib/appVersion.ts).
// Checked when the app starts, when it comes back to the front and every 30
// minutes while open. It cannot be dismissed: an outdated app can fail in ways
// that look like wrong input ("Invalid code"). On the web, RELOAD loads the
// current version (pages are fetched network-first).
import { useEffect, useState } from 'react'
import { AppState, Platform, Pressable, Text, View } from 'react-native'
import { ModalSheet, ModalBody } from './ModalSheet'
import { buttonStyles } from '../../lib/buttonStyles'
import { appIsOutdated, UPDATE_TEXT } from '../../lib/appVersion'

const RECHECK_MS = 30 * 60_000

export function AppUpdateNotice() {
  const [outdated, setOutdated] = useState(false)

  useEffect(() => {
    let live = true
    const check = () => { appIsOutdated().then((o) => { if (live && o) setOutdated(true) }) }
    check()
    const timer = setInterval(check, RECHECK_MS)
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') check() })
    const onVisible = () => { if (typeof document !== 'undefined' && document.visibilityState === 'visible') check() }
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
    return () => {
      live = false
      clearInterval(timer)
      sub.remove()
      if (Platform.OS === 'web' && typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  if (!outdated) return null
  return (
    <ModalSheet visible onClose={() => {}} title="Update AUTON" closeButton={false}
      footer={Platform.OS === 'web' ? (
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
          <Pressable onPress={() => window.location.reload()}
            style={({ pressed }) => ({ ...buttonStyles.ghost.container, opacity: pressed ? 0.7 : 1 })}>
            <Text style={buttonStyles.ghost.text as any}>RELOAD</Text>
          </Pressable>
        </View>
      ) : undefined}
    >
      <ModalBody>{UPDATE_TEXT}</ModalBody>
    </ModalSheet>
  )
}
