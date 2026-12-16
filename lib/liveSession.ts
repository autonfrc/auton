// Polling only with a live session (owner, 2026-11-19). A tab whose session
// ended without this tab hearing about it (expired, or revoked from another
// tab or device) kept its in-memory team and polled every minute as anon, and
// every poll was a 401 (the 2026-11-19 log review). Every timer that queries
// the server asks this first; reading the session is local (supabase-js keeps
// it in memory and storage, refreshing it when due).
import { supabase } from './supabase'

export async function hasLiveSession(): Promise<boolean> {
  try {
    const { data } = await supabase.auth.getSession()
    const s = data.session
    return !!s && (s.expires_at ?? 0) * 1000 > Date.now()
  } catch {
    return false
  }
}
