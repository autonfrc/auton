import { useEffect, useState } from 'react'
import { kv } from './kv'

const P = 'auton:sk:'

export function useCachedCount(key: string, fallback = 3): [number, (n: number) => void] {
  const [count, setCount] = useState(fallback)
  useEffect(() => {
    const v = kv.get(P + key)
    if (v !== null) setCount(Math.max(1, parseInt(v, 10)))
  }, [key])
  const persist = (n: number) => {
    setCount(n)
    kv.set(P + key, String(n))
  }
  return [count, persist]
}

// Clears schedule.tsx's cached meetings skeleton-row count for one team —
// this namespace (auton:sk:*) is separate from lib/dataCache.ts's auton:dc:*
// and is NOT swept by that file's clearScopeDC/clearUserDC. Added after a
// season rollover left a stale skeleton row count behind for the reset team
// (see CLAUDE.md's Tier-2 caching rule). Scoped to the 'meetings:' key only
// — this cache is also used for roster/buildlog/hours-leaderboard counts
// under their own key prefixes, none of which season rollover invalidates.
export async function clearScopeSK(teamNumber: number): Promise<void> {
  for (const k of kv.keys()) if (k.startsWith(`${P}meetings:${teamNumber}`)) kv.remove(k)
}
