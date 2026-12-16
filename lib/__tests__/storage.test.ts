// lib/kv (native and web) and lib/authStorage (native): the synchronous storage
// behind first-paint caches, and the encrypted session store (native item 10).
const mockSecure = new Map<string, string>()
const mockSecureOpts: unknown[] = []
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlockThisDeviceOnly',
  getItem: (k: string) => mockSecure.get(k) ?? null,
  setItem: (k: string, v: string, o: unknown) => { mockSecure.set(k, v); mockSecureOpts.push(o) },
}))
jest.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256) }))

declare const __dirname: string
import { kv, sessionKv } from '../kv'
import * as web from '../kv.web'
import { authStorage, readStoredSessionRaw } from '../authStorage'

describe('kv (native, MMKV)', () => {
  beforeEach(() => { for (const k of kv.keys()) kv.remove(k) })
  it('sets, gets, lists and removes', () => {
    kv.set('auton:currentTeamNumber', '900040')
    expect(kv.get('auton:currentTeamNumber')).toBe('900040')
    expect(kv.keys()).toEqual(['auton:currentTeamNumber'])
    kv.remove('auton:currentTeamNumber')
    expect(kv.get('auton:currentTeamNumber')).toBeNull()
  })
  it('sessionKv is memory, separate from kv', () => {
    sessionKv.set('seg', 'join')
    expect(sessionKv.get('seg')).toBe('join')
    expect(kv.get('seg')).toBeNull()
  })
})

describe('kv.web (localStorage)', () => {
  const g = globalThis as unknown as { window?: unknown }
  const saved = g.window
  afterEach(() => { g.window = saved })
  it('is safe with no window (the static render)', () => {
    g.window = undefined
    expect(web.kv.get('x')).toBeNull()
    expect(() => web.kv.set('x', '1')).not.toThrow()
    expect(web.kv.keys()).toEqual([])
  })
  it('is safe when storage throws (blocked)', () => {
    g.window = { get localStorage(): Storage { throw new Error('blocked') } }
    expect(web.kv.get('x')).toBeNull()
    expect(() => web.kv.remove('x')).not.toThrow()
  })
  it('reads and writes localStorage', () => {
    const m = new Map<string, string>()
    g.window = { localStorage: { get length() { return m.size }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, removeItem: (k: string) => { m.delete(k) } } }
    web.kv.set('a', '1')
    expect(web.kv.get('a')).toBe('1')
    expect(web.kv.keys()).toEqual(['a'])
  })
})

describe('authStorage (native)', () => {
  it('keeps the session in its own encrypted store, keyed from secure storage', () => {
    authStorage.setItem('sb-ref-auth-token', JSON.stringify({ user: { id: 'u1' } }))
    const key = mockSecure.get('auton.session-key')
    expect(key).toHaveLength(32)
    expect(mockSecureOpts[0]).toEqual({ keychainAccessible: 'afterFirstUnlockThisDeviceOnly' })
    expect(readStoredSessionRaw()).toContain('"u1"')
    // Not in the plain store that the cache hygiene sweeps.
    expect(kv.keys().some((k) => k.startsWith('sb-'))).toBe(false)
    authStorage.removeItem('sb-ref-auth-token')
    expect(readStoredSessionRaw()).toBeNull()
  })
})

describe('no direct browser storage outside the storage modules', () => {
  // Everything goes through lib/kv (localStorage / MMKV) or lib/authStorage, so
  // the same code works on native and the shared-device cleanup sees every key.
  // Web-only by design: the kiosk token on the web (native: AsyncStorage, then
  // secure storage, item 15), the offline queue's backup (web-only, IndexedDB),
  // the window-scroll flag clean-up, and pageStateStore's per-tab copies.
  const fs = jest.requireActual('fs') as { readdirSync(d: string, o: { withFileTypes: true }): { name: string; isDirectory(): boolean }[]; readFileSync(f: string, e: string): string }
  const path = jest.requireActual('path') as { join(...p: string[]): string; relative(a: string, b: string): string; sep: string }
  const ROOT = path.join(__dirname, '..', '..')
  const ALLOWED = new Set(['lib/kv.web.ts', 'lib/kiosk.ts', 'lib/offline/queue.ts', 'lib/windowScroll.ts', 'lib/pageStateStore.ts'])
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === '__tests__' || e.name === 'node_modules' ? [] : walk(path.join(d, e.name)))
      : /\.(ts|tsx)$/.test(e.name) ? [path.join(d, e.name)] : [])
  it('finds none', () => {
    const bad = ['app', 'components', 'lib', 'shared'].flatMap((d) => walk(path.join(ROOT, d)))
      .map((f) => path.relative(ROOT, f).split(path.sep).join('/'))
      .filter((f) => !ALLOWED.has(f))
      .filter((f) => /\b(localStorage|sessionStorage)\.(getItem|setItem|removeItem|key\(|length|clear)/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')))
    expect(bad).toEqual([])
  })
})
