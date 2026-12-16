// Offline storage on the web: IndexedDB "auton-offline" (moved unchanged from
// lib/offline/store.ts, 2026-11-26). Two stores: "kv" (rememberQuery's kept
// answers) and "queue" (scouting entries waiting to upload, keyed by
// client_id). Native: lib/offline/deviceDb.ts (MMKV). Every call resolves,
// never throws: with storage unavailable, reads give nothing and writes do nothing.

export type OfflineStore = 'kv' | 'queue'

const DB_NAME = 'auton-offline'

/** A database that doesn't answer (blocked, lost) must not hold anything up. */
const DB_LIMIT_MS = 4000
const limited = <T>(p: Promise<T>, late: T): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([p, new Promise<T>((r) => { timer = setTimeout(() => r(late), DB_LIMIT_MS) })]).finally(() => clearTimeout(timer))
}

let dbPromise: Promise<IDBDatabase | null> | null = null
function db(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null)
      const req = indexedDB.open(DB_NAME, 2)
      req.onupgradeneeded = () => {
        const d = req.result
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv')
        if (!d.objectStoreNames.contains('queue')) d.createObjectStore('queue', { keyPath: 'client_id' })
      }
      req.onsuccess = () => {
        // iOS drops the connection in the background: open a new one next time.
        req.result.onclose = () => { dbPromise = null }
        req.result.onversionchange = () => { req.result.close(); dbPromise = null }
        resolve(req.result)
      }
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch { resolve(null) }
  })
  return dbPromise
}

type Done<T> = { ok: boolean; value: T | null }
async function run<T>(mode: IDBTransactionMode, stores: string[], fn: (t: IDBTransaction) => IDBRequest<T> | void): Promise<Done<T>> {
  const no: Done<T> = { ok: false, value: null }
  for (let attempt = 0; attempt < 2; attempt++) {
    const d = await limited(db(), null)
    if (!d) { if (typeof indexedDB !== 'undefined') dbPromise = null; return no }
    let t: IDBTransaction
    try { t = d.transaction(stores, mode) } catch { dbPromise = null; continue } // a lost connection: once more
    const done = new Promise<Done<T>>((resolve) => {
      t.onerror = () => resolve(no)
      t.onabort = () => resolve(no)
      try {
        const r = fn(t)
        t.oncomplete = () => resolve({ ok: true, value: r ? (r.result as T) : null })
      } catch { resolve(no) }
    })
    return limited(done, no)
  }
  return no
}

function tx<T>(store: OfflineStore, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | null> {
  return run<T>(mode, [store], (t) => fn(t.objectStore(store))).then((r) => r.value)
}

export async function dbGet<T>(store: OfflineStore, key: string): Promise<T | null> {
  return (await tx<T | undefined>(store, 'readonly', (s) => s.get(key))) ?? null
}

/** The queue store keeps its key inside the value (client_id). true when it was stored. */
export async function dbPut(store: OfflineStore, key: string, value: unknown): Promise<boolean> {
  return (await run('readwrite', [store], (t) => { const s = t.objectStore(store); return store === 'queue' ? s.put(value) : s.put(value, key) })).ok
}

/** Puts `value` (or deletes, when null) only while `when(current)` holds; one transaction. */
export async function dbUpdateIf<T>(store: OfflineStore, key: string, when: (cur: T | null) => boolean, value: unknown): Promise<void> {
  await run('readwrite', [store], (t) => {
    const s = t.objectStore(store)
    const r = s.get(key)
    r.onsuccess = () => {
      if (!when((r.result as T | undefined) ?? null)) return
      if (value === null) s.delete(key); else if (store === 'queue') s.put(value); else s.put(value, key)
    }
  })
}

/** Phones keep the signing key in the encrypted session store; the web keeps it in "kv". */
export async function dbClearSecretsExcept(_userId: string | null): Promise<void> {}

export async function dbDelete(store: OfflineStore, keys: string[]): Promise<void> {
  if (!keys.length) return
  await tx(store, 'readwrite', (s) => { for (const k of keys) s.delete(k) })
}

export async function dbAll<T>(store: OfflineStore): Promise<T[]> {
  return (await tx<T[]>(store, 'readonly', (s) => s.getAll())) ?? []
}

/** With whether the read completed: an empty answer is not an empty store. */
export async function dbAllOk<T>(store: OfflineStore): Promise<{ ok: boolean; value: T[] }> {
  const r = await run<T[]>('readonly', [store], (t) => t.objectStore(store).getAll())
  return { ok: r.ok, value: r.value ?? [] }
}

export async function dbKeys(store: OfflineStore): Promise<string[]> {
  const keys = (await tx<IDBValidKey[]>(store, 'readonly', (s) => s.getAllKeys())) ?? []
  return keys.filter((k): k is string => typeof k === 'string')
}

/**
 * Sign Out (lib/deviceSignOut.ts): everything kept goes except `keepUser`'s, and the
 * waiting entries of each person in `queues` saved up to then. One transaction; true only
 * when it completed (or this browser keeps nothing at all).
 */
export async function dbWipe(keepUser: string | null, queues: { userId: string; upTo: number }[]): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return true
  const r = await run('readwrite', ['kv', 'queue'], (t) => {
    const kv = t.objectStore('kv')
    const keys = kv.getAllKeys()
    keys.onsuccess = () => { for (const k of keys.result) if (typeof k !== 'string' || !keepUser || !k.startsWith(keepUser + ':')) kv.delete(k) }
    if (!queues.length) return
    const q = t.objectStore('queue')
    const all = q.getAll()
    all.onsuccess = () => {
      for (const e of all.result as { client_id: string; user_id: string; saved_at?: number }[]) {
        if (queues.some((x) => e.user_id === x.userId && (e.saved_at ?? 0) <= x.upTo)) q.delete(e.client_id)
      }
    }
  })
  return r.ok
}
