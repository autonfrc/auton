import { useEffect, useState } from 'react'
import { Platform, useWindowDimensions } from 'react-native'

// False during the server render and the first client (hydration) render, true after mount.
export function useHydrated(): boolean {
  const [h, setH] = useState(false)
  useEffect(() => setH(true), [])
  return h
}

const IS_WEB = Platform.OS === 'web'

// The static prerender has no window: react-native-web reports 0 x 0 on the server, so the
// prerendered HTML is the compact layout. The first client render must reproduce that exactly
// or React throws hydration error #418, so on web report 0 x 0 until mount and the real size
// afterwards. Native never prerenders. Shared by every screen that branches layout on
// width/height — originally local to home.tsx (a695533), extracted here so chat.tsx,
// competition.tsx, and hours.tsx can use the same fix instead of duplicating or omitting it.
export function useSsrSafeWindowDimensions() {
  const dims = useWindowDimensions()
  const hydrated = useHydrated()
  return !IS_WEB || hydrated ? dims : { ...dims, width: 0, height: 0 }
}
