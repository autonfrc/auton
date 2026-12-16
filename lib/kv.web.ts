// Synchronous key-value storage, web version: the browser's localStorage (kv) and
// sessionStorage (sessionKv). Native uses MMKV (lib/kv.ts); callers never touch
// localStorage directly, so the same code paints its first-paint caches on both.
//
// Every call is safe in the static render (no window), in a private window and
// with storage blocked: reads give null / [], writes do nothing.

type Store = {
  get(key: string): string | null
  set(key: string, value: string): void
  remove(key: string): void
  keys(): string[]
}

function wrap(pick: () => Storage | null | undefined): Store {
  const s = (): Storage | null => {
    try { return typeof window === 'undefined' ? null : (pick() ?? null) } catch { return null }
  }
  return {
    get(key) { try { return s()?.getItem(key) ?? null } catch { return null } },
    set(key, value) { try { s()?.setItem(key, value) } catch { /* full or blocked */ } },
    remove(key) { try { s()?.removeItem(key) } catch { /* blocked */ } },
    keys() {
      const st = s()
      if (!st) return []
      const out: string[] = []
      try { for (let i = 0; i < st.length; i++) { const k = st.key(i); if (k) out.push(k) } } catch { /* blocked */ }
      return out
    },
  }
}

/** Persistent storage (localStorage). */
export const kv: Store = wrap(() => window.localStorage)

/** Storage for this tab only (sessionStorage). */
export const sessionKv: Store = wrap(() => window.sessionStorage)
