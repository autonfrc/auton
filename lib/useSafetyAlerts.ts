// Open safety flags on the current team that the signed-in person may see
// (CTO feedback Phase 5, migration 153). RLS only returns flags to the team's
// safety contacts (the team admin and the adults they added), so for everyone
// else this is always 0 and nothing shows.
//
// safety_flags is not in the Realtime publication (nothing about a flag should
// be broadcast), so the count is re-read on every navigation and once a minute.
// Only for an adult with a loaded membership (only adults can be safety
// contacts; a membership exists only with a live session) and only while the
// tab is visible: a signed-out tab used to poll this once a minute as anon,
// and every poll was a permission-denied error (2026-11-16 log review).
import { useCallback, useEffect, useState } from 'react'
import { usePathname } from 'expo-router'
import { supabase } from './supabase'
import { useTeam } from './useTeam'
import { useAccess } from './access'
import { hasLiveSession } from './liveSession'

const POLL_MS = 60_000

export function useSafetyAlerts(): { openCount: number; refresh: () => void } {
  const pathname = usePathname()
  const { currentTeamNumber } = useTeam()
  const { isAdult } = useAccess()
  const [openCount, setOpenCount] = useState(0)

  const refresh = useCallback(() => {
    if (!currentTeamNumber || !isAdult) { setOpenCount(0); return }
    supabase
      .from('safety_flags')
      .select('id', { count: 'exact', head: true })
      .eq('team_number', currentTeamNumber)
      .eq('status', 'open')
      .then(({ count, error }) => { if (!error && count !== null) setOpenCount(count) })
  }, [currentTeamNumber, isAdult])

  useEffect(() => { refresh() }, [refresh, pathname])
  useEffect(() => {
    if (!currentTeamNumber || !isAdult) return
    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
    // Never without a live session (lib/liveSession.ts).
    const poll = () => { if (!hidden()) hasLiveSession().then((ok) => { if (ok) refresh() }) }
    const id = setInterval(poll, POLL_MS)
    const onVisible = poll
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(id)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh, currentTeamNumber, isAdult])

  return { openCount, refresh }
}
