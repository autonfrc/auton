// Network status on Android/iOS (native item #21, 2026-11-26; web:
// lib/offline/network.web.ts). NetInfo tells the app when there is no
// connection, or a connection with no internet (venue Wi-Fi), so offline
// scouting answers from the device at once instead of waiting out a request.
import { AppState } from 'react-native'
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo'

let offline = false
let known: Promise<void> = Promise.resolve()
const reconnect = new Set<() => void>()
const changed = new Set<(offline: boolean) => void>()
let watching = false

function isOffline(s: NetInfoState): boolean {
  return s.isConnected === false || s.isInternetReachable === false
}

function watch() {
  if (watching) return
  watching = true
  try {
    NetInfo.addEventListener((s) => {
      const was = offline
      offline = isOffline(s)
      if (was && !offline) for (const cb of reconnect) cb()
      if (was !== offline) for (const cb of changed) cb(offline)
    })
    // NetInfo answers asynchronously; give it at most 1.5 s at app start.
    known = Promise.race([
      NetInfo.fetch().then((s) => { offline = isOffline(s) }).catch(() => {}),
      new Promise<void>((r) => setTimeout(r, 1500)),
    ])
  } catch { /* NetInfo missing (an older build): behave as online */ }
}
watch()

/** True only when the device is known to be offline. */
export function isKnownOffline(): boolean {
  return offline
}

/** Resolves once NetInfo has answered (or after 1.5 s). */
export function whenNetworkKnown(): Promise<void> {
  watch()
  return known
}

/** Calls `cb` when the connection comes back. Returns an unsubscribe. */
export function onReconnect(cb: () => void): () => void {
  watch()
  reconnect.add(cb)
  return () => { reconnect.delete(cb) }
}

/** Calls `cb` each time the device goes offline or comes back. Returns an unsubscribe. */
export function onOfflineChange(cb: (offline: boolean) => void): () => void {
  watch()
  changed.add(cb)
  return () => { changed.delete(cb) }
}

/** Calls `cb` when the app comes back to the front. */
export function onForeground(cb: () => void): () => void {
  const sub = AppState.addEventListener('change', (st) => { if (st === 'active') cb() })
  return () => sub.remove()
}
