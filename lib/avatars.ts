import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { getSignedDownloadUrl } from './teamFiles'

// Refresh before the signed URL's own 60-minute expiry — same TTL and reasoning
// as components/ui/FileRow.tsx's per-download cache.
const URL_TTL_MS = 55 * 60 * 1000

type CacheEntry = { url: string | null; expiresAt: number }

// Session-lifetime cache, shared across every <Avatar> instance — the same
// user's avatar showing in the sidebar, a roster row, and a dozen chat
// messages resolves once, not once per render site.
const cache: Map<string, CacheEntry> = new Map()
const inflight: Map<string, Promise<string | null>> = new Map()

// Subscribers per userId — lets invalidateAvatarCache() force every already-
// mounted useAvatarUrl(userId) to re-fetch immediately, not just new mounts.
// Without this, a component that was on screen before an upload (e.g. the
// settings page's own avatar preview) would keep showing the stale value
// until it happened to unmount/remount, since its effect only re-runs on
// [userId] and userId doesn't change across an upload.
const listeners: Map<string, Set<() => void>> = new Map()

function subscribe(userId: string, cb: () => void): () => void {
  let set = listeners.get(userId)
  if (!set) { set = new Set(); listeners.set(userId, set) }
  set.add(cb)
  return () => {
    set!.delete(cb)
    if (set!.size === 0) listeners.delete(userId)
  }
}

async function resolveAvatarUrl(userId: string): Promise<string | null> {
  const { data } = await supabase.from('profiles').select('avatar_url').eq('id', userId).maybeSingle()
  const path = data?.avatar_url
  if (!path) return null
  try {
    return await getSignedDownloadUrl(path, 'avatars')
  } catch {
    // RLS block (not a teammate), object missing, or network failure — all
    // resolve to "no avatar," letting the caller fall back to initials.
    return null
  }
}

function cachedUrl(userId: string): string | null {
  const cached = cache.get(userId)
  return cached && cached.expiresAt > Date.now() ? cached.url : null
}

// Returns the signed avatar URL for a user, or null while loading / if the
// user has no avatar / if the fetch fails — callers render initials for all
// three cases identically, so there's never a spinner or a flash.
export function useAvatarUrl(userId: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(() => (userId ? cachedUrl(userId) : null))

  useEffect(() => {
    if (!userId) { setUrl(null); return }
    let cancelled = false

    function load() {
      const cached = cache.get(userId!)
      if (cached && cached.expiresAt > Date.now()) {
        setUrl(cached.url)
        return
      }
      let promise = inflight.get(userId!)
      if (!promise) {
        promise = resolveAvatarUrl(userId!)
        inflight.set(userId!, promise)
        promise.finally(() => inflight.delete(userId!))
      }
      promise.then((resolved) => {
        if (cancelled) return
        cache.set(userId!, { url: resolved, expiresAt: Date.now() + URL_TTL_MS })
        setUrl(resolved)
      })
    }

    load()
    const unsubscribe = subscribe(userId, load)
    return () => { cancelled = true; unsubscribe() }
  }, [userId])

  return url
}

// Call after an avatar upload/removal so every mounted <Avatar> for this user
// picks up the change immediately instead of waiting out the cache TTL.
export function invalidateAvatarCache(userId: string): void {
  cache.delete(userId)
  inflight.delete(userId)
  listeners.get(userId)?.forEach((cb) => cb())
}
