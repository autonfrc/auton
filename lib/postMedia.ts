import { useEffect, useState } from 'react'
import { getSignedDownloadUrl } from './teamFiles'

// Build-log photos live in the PRIVATE post-media bucket (migration 115). A
// row's media[] holds storage paths; anything that renders a photo turns each
// path into a short-lived signed URL first. The read policy on storage.objects
// only signs for the uploader or a member of the entry's team, so a path
// copied out of the app is worthless to anyone else.
//
// Same approach as lib/avatars.ts: a session-lifetime cache so the same photo
// showing in a list card and again on its detail screen is signed once, and a
// TTL shorter than the URL's own 60-minute expiry so we never hand out a URL
// that is about to die.
const URL_TTL_MS = 55 * 60 * 1000

type CacheEntry = { url: string | null; expiresAt: number }
const cache = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<string | null>>()

function cached(path: string): string | null | undefined {
  const c = cache.get(path)
  return c && c.expiresAt > Date.now() ? c.url : undefined
}

// Tolerates a legacy full public URL by reducing it to its path — only relevant
// for a row written before migration 115 rewrote them, but it costs nothing.
function toPath(value: string): string {
  const m = value.match(/\/post-media\/([^?#]+)$/)
  return m ? decodeURIComponent(m[1]) : value
}

async function resolve(path: string): Promise<string | null> {
  const hit = cached(path)
  if (hit !== undefined) return hit
  let p = inflight.get(path)
  if (!p) {
    p = getSignedDownloadUrl(path, 'post-media')
      .then((u) => u as string | null)
      // RLS block (not on that team), object missing, or network failure — all
      // resolve to "no image" so the caller simply renders nothing for it.
      .catch(() => null)
    inflight.set(path, p)
    p.finally(() => inflight.delete(path))
  }
  const url = await p
  cache.set(path, { url, expiresAt: Date.now() + URL_TTL_MS })
  return url
}

/**
 * Signed display URLs for a row's media paths, index-aligned with `media`.
 * An entry is `null` while it is still resolving or if it cannot be signed —
 * render nothing for `null`, never a broken <Image>.
 */
export function usePostMediaUrls(media: string[] | null | undefined): (string | null)[] {
  const key = (media ?? []).join('|')
  const [urls, setUrls] = useState<(string | null)[]>(() =>
    (media ?? []).map((m) => cached(toPath(m)) ?? null),
  )

  useEffect(() => {
    const paths = (media ?? []).map(toPath)
    if (paths.length === 0) { setUrls([]); return }
    let cancelled = false
    Promise.all(paths.map(resolve)).then((resolved) => {
      if (!cancelled) setUrls(resolved)
    })
    return () => { cancelled = true }
    // `key` stands in for `media`: callers pass a fresh array each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return urls
}
