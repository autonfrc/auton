// The two lists that must never outlive the account's right to see them: parent
// contacts and the safety contacts / outside addresses (owner, 2026-11-27). The
// rules and the storage are in lib/pageStateStore.ts; this is the React side.
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { useFocusEffect } from 'expo-router'
import { usePageScope } from './pageState'
import { useTeam } from './useTeam'
import { noteLiveCheckFailed, readSensitive, sensitiveAllowed, sensitiveVersion, subscribeSensitive, writeSensitive } from './pageStateStore'

const zero = () => 0

/** The remembered list, read from the guarded store on every render (no local
 *  copy). `empty` must be a stable value. The setter does nothing while shut. */
export function useSensitiveState<T>(name: string, empty: T): [T, (v: T) => void] {
  const { userId, team } = usePageScope()
  useSyncExternalStore(subscribeSensitive, sensitiveVersion, zero)
  const set = useCallback((v: T) => writeSensitive(userId, team, name, v), [userId, team, name])
  return [readSensitive(userId, team, name, empty), set]
}

/** Whether this list may be shown right now. */
export function useSensitiveAllowed(name: string): boolean {
  const { userId, team } = usePageScope()
  useSyncExternalStore(subscribeSensitive, sensitiveVersion, zero)
  return sensitiveAllowed(userId, team, name)
}

/** A list's own query failed: take the remembered lists down. */
export function useSensitiveQueryFailed(): () => void {
  const { userId } = usePageScope()
  return useCallback(() => { if (userId) noteLiveCheckFailed(userId) }, [userId])
}

export const RECHECK_MS = 60_000

/** While the screen is focused, re-check the membership live every minute. There
 *  is no push event for a membership change, so this (with the check on focus and
 *  on every load) bounds how long a list can stay up after access is lost. */
export function useMembershipWatch(): void {
  const { recheck } = useTeam()
  useFocusEffect(useCallback(() => {
    const t = setInterval(() => { void recheck() }, RECHECK_MS)
    return () => clearInterval(t)
  }, [recheck]))
}

/** Runs `fn` when the list may no longer be shown (close dialogs that show it). */
export function useOnSensitiveLost(allowed: boolean, fn: () => void): void {
  const was = useRef(allowed)
  useEffect(() => {
    if (was.current && !allowed) fn()
    was.current = allowed
  }, [allowed]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** Loads again when a purged or shut list may be shown once more. A load already
 *  running is never doubled (its own check is what reopens the list). */
export function useSensitiveReload(allowed: boolean, remembered: boolean, settled: boolean, busy: { current: number }, load: () => unknown): void {
  useEffect(() => {
    if (allowed && settled && !remembered && busy.current === 0) void load()
  }, [allowed, remembered]) // eslint-disable-line react-hooks/exhaustive-deps
}
