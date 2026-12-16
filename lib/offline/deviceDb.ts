// Offline storage on Android/iOS (native item #21, 2026-11-26): one MMKV file
// "auton-offline" in place of the web's IndexedDB (lib/offline/deviceDb.web.ts),
// with the same two stores as key prefixes: "kv/" (rememberQuery's kept answers)
// and "queue/" (scouting entries waiting to upload, keyed by client_id). Values
// are JSON. Like the web store it holds scouting data the person could already
// see, never a credential; the app's Android backup is off (app.json).
import { createMMKV } from 'react-native-mmkv'
import { dropSecretsExcept } from '../authStorage'

export type OfflineStore = 'kv' | 'queue'

let mmkv: ReturnType<typeof createMMKV> | null = null
function m() {
  if (!mmkv) { try { mmkv = createMMKV({ id: 'auton-offline' }) } catch { mmkv = null } }
  return mmkv
}
const prefix = (store: OfflineStore) => `${store}/`

export async function dbGet<T>(store: OfflineStore, key: string): Promise<T | null> {
  try { const raw = m()?.getString(prefix(store) + key); return raw ? (JSON.parse(raw) as T) : null } catch { return null }
}

export async function dbPut(store: OfflineStore, key: string, value: unknown): Promise<boolean> {
  try { const d = m(); if (!d) return false; d.set(prefix(store) + key, JSON.stringify(value)); return d.getString(prefix(store) + key) !== undefined } catch { return false /* storage full or unavailable */ }
}

/** Puts `value` (or deletes, when null) only while `when(current)` holds; read and write are one step. */
export async function dbUpdateIf<T>(store: OfflineStore, key: string, when: (cur: T | null) => boolean, value: unknown): Promise<void> {
  try {
    const d = m(); if (!d) return
    const raw = d.getString(prefix(store) + key)
    if (!when(raw ? (JSON.parse(raw) as T) : null)) return
    if (value === null) d.remove(prefix(store) + key); else d.set(prefix(store) + key, JSON.stringify(value))
  } catch { /* unavailable */ }
}

/** Other accounts' signing keys in the encrypted session store (lib/offline/store.ts clearOfflineExcept). */
export async function dbClearSecretsExcept(userId: string | null): Promise<void> {
  dropSecretsExcept(userId)
  // A signing key an earlier test build kept in this plain store goes too, the current account's included.
  await dbDelete('kv', (await dbKeys('kv')).filter((k) => k.endsWith(':-:signing_key')))
}

export async function dbDelete(store: OfflineStore, keys: string[]): Promise<void> {
  try { for (const k of keys) m()?.remove(prefix(store) + k) } catch { /* unavailable */ }
}

/** With whether the read completed: an empty answer is not an empty store. */
export async function dbAllOk<T>(store: OfflineStore): Promise<{ ok: boolean; value: T[] }> {
  return m() ? { ok: true, value: await dbAll<T>(store) } : { ok: false, value: [] }
}

export async function dbKeys(store: OfflineStore): Promise<string[]> {
  try { return (m()?.getAllKeys() ?? []).filter((k) => k.startsWith(prefix(store))).map((k) => k.slice(prefix(store).length)) } catch { return [] }
}

export async function dbAll<T>(store: OfflineStore): Promise<T[]> {
  const out: T[] = []
  for (const k of await dbKeys(store)) { const v = await dbGet<T>(store, k); if (v !== null) out.push(v) }
  return out
}

/** Sign Out (lib/deviceSignOut.ts): everything kept goes except `keepUser`'s, and the waiting
 *  entries of each person in `queues` saved up to then. true when the storage took it. */
export async function dbWipe(keepUser: string | null, queues: { userId: string; upTo: number }[]): Promise<boolean> {
  // The signing keys in the encrypted session store go too (lib/offline/signingKeyStore.ts).
  const secretsGone = dropSecretsExcept(keepUser)
  if (!m()) return false
  await dbDelete('kv', (await dbKeys('kv')).filter((k) => !keepUser || !k.startsWith(keepUser + ':')))
  const gone = (await dbAll<{ client_id: string; user_id: string; saved_at?: number }>('queue'))
    .filter((e) => queues.some((q) => q.userId === e.user_id && (e.saved_at ?? 0) <= q.upTo)).map((e) => e.client_id)
  await dbDelete('queue', gone)
  const left = new Set(await dbKeys('queue'))
  return secretsGone && !gone.some((id) => left.has(id)) && (await dbKeys('kv')).every((k) => !!keepUser && k.startsWith(keepUser + ':'))
}
