// Network status on the web (native: lib/offline/network.ts, NetInfo).
// Browsers only know "definitely offline" (navigator.onLine false); a venue
// Wi-Fi with no internet still says online, which rememberQuery's patience
// timer covers.

/** True only when the device is known to be offline. */
export function isKnownOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

/** Resolves once the network state is known (at once on the web). */
export function whenNetworkKnown(): Promise<void> {
  return Promise.resolve()
}

/** Calls `cb` when the connection comes back. Returns an unsubscribe. */
export function onReconnect(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener('online', cb)
  return () => window.removeEventListener('online', cb)
}

/** Calls `cb` each time the device goes offline or comes back. Returns an unsubscribe. */
export function onOfflineChange(cb: (offline: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const h = () => cb(isKnownOffline())
  window.addEventListener('online', h)
  window.addEventListener('offline', h)
  return () => { window.removeEventListener('online', h); window.removeEventListener('offline', h) }
}

/** Calls `cb` when the app comes back to the front (tab shown again). */
export function onForeground(cb: () => void): () => void {
  if (typeof document === 'undefined') return () => {}
  const h = () => { if (document.visibilityState === 'visible') cb() }
  document.addEventListener('visibilitychange', h)
  return () => document.removeEventListener('visibilitychange', h)
}
