// Synchronous key-value storage, native version (web: lib/kv.web.ts).
//
// kv: MMKV, synchronous, so first-paint caches (team number, role, counts) are
// read before the first frame exactly as localStorage is on the web. It holds
// the same non-secret values the web keeps in localStorage; the sign-in session
// is NOT here (lib/authStorage.ts keeps it encrypted, its key in the device's
// secure storage). Android backup is off for the app (app.json allowBackup).
//
// sessionKv: process memory, the native equivalent of one browser tab's
// sessionStorage (gone when the app is closed).
import { createMMKV } from 'react-native-mmkv'

type Store = {
  get(key: string): string | null
  set(key: string, value: string): void
  remove(key: string): void
  keys(): string[]
}

const mmkv = createMMKV({ id: 'auton' })

export const kv: Store = {
  get(key) { try { return mmkv.getString(key) ?? null } catch { return null } },
  set(key, value) { try { mmkv.set(key, value) } catch { /* storage unavailable */ } },
  remove(key) { try { mmkv.remove(key) } catch { /* storage unavailable */ } },
  keys() { try { return mmkv.getAllKeys() } catch { return [] } },
}

const memory = new Map<string, string>()

export const sessionKv: Store = {
  get: (key) => memory.get(key) ?? null,
  set: (key, value) => { memory.set(key, value) },
  remove: (key) => { memory.delete(key) },
  keys: () => [...memory.keys()],
}
