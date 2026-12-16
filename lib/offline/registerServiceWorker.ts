import { Platform } from 'react-native'

// Offline scouting, phase 1 (owner, 2026-11-24; docs/plans/offline-scouting.md
// section 1): registers /sw.js (public/sw.js), only on the app's own host and
// only after the page has loaded, so it never competes with the first paint.
// The worker keeps the app shell and the scouting pages for offline use and
// never stores an API response (Supabase is another origin it ignores).

export const APP_HOST = 'app.autonfrc.com'

/** Service workers exist here and this is the app's own host. */
export function offlineCapable(): boolean {
  return Platform.OS === 'web' && typeof window !== 'undefined' && window.location.hostname === APP_HOST
    && typeof navigator !== 'undefined' && 'serviceWorker' in navigator
}

export function registerServiceWorker(): void {
  if (!offlineCapable()) return
  const go = () => { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* offline use just isn't available */ }) }
  if (document.readyState === 'complete') setTimeout(go, 0)
  else window.addEventListener('load', go, { once: true })
}
