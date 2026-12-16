// Storage behind lib/pageState.ts (kept apart so lib/cacheHygiene.ts can
// clear it without importing the React hooks and contexts). See that file.
import { Platform } from 'react-native'
import { storedUserId } from './storedUser'

export const PAGE_STATE_PREFIX = 'auton:ss:'
export const mem = new Map<string, unknown>()
export const scrollMem = new Map<string, number>()
let memOwner: string | null = null
export function getMemOwner(): string | null { return memOwner }

function ss(): Storage | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null
  try { return window.sessionStorage ?? null } catch { return null }
}

export function fullKey(userId: string, team: number, name: string): string {
  return `${userId}:${team}:${name}`
}

// Sets survive a JSON round trip as arrays (expanded-row sets).
function encode(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (x instanceof Set ? { __set: [...x] } : x))
}
function decode<T>(raw: string): T {
  return JSON.parse(raw, (_k, x) => (x && typeof x === 'object' && Array.isArray(x.__set) ? new Set(x.__set) : x)) as T
}

export function ssRead<T>(key: string): T | undefined {
  const s = ss(); if (!s) return undefined
  try { const raw = s.getItem(PAGE_STATE_PREFIX + key); return raw === null ? undefined : decode<T>(raw) } catch { return undefined }
}
function ssWrite(key: string, v: unknown): void {
  const s = ss(); if (!s) return
  try { s.setItem(PAGE_STATE_PREFIX + key, encode(v)) } catch { /* full or blocked: memory still works */ }
}

export function remember(key: string, userId: string, v: unknown, persist: boolean) {
  // An answer that arrives after a sign-out must not be kept for that person.
  if (storedUserId() !== userId) return
  if (memOwner !== userId) { mem.clear(); memOwner = userId; resetSensitiveAccess() }
  mem.set(key, v)
  if (persist) ssWrite(key, v)
}

/** Drops everything not belonging to `currentUserId` (null: everything),
 *  from memory and from this tab's sessionStorage. Called on every auth
 *  event (lib/cacheHygiene.ts) and on sign-out. */
export function clearForeignPageState(currentUserId: string | null): void {
  if (memOwner !== currentUserId) { mem.clear(); scrollMem.clear(); memOwner = currentUserId; resetSensitiveAccess() }
  const s = ss(); if (!s) return
  try {
    const drop: string[] = []
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i)
      if (!k || !k.startsWith(PAGE_STATE_PREFIX)) continue
      const owner = k.slice(PAGE_STATE_PREFIX.length).split(':')[0]
      if (!currentUserId || owner !== currentUserId) drop.push(k)
    }
    for (const k of drop) s.removeItem(k)
  } catch { /* storage unavailable */ }
}

/** Forgets one team's entries for this user (season rollover, leaving). */
export function clearTeamPageState(userId: string, team: number): void {
  const prefix = `${userId}:${team}:`
  for (const k of [...mem.keys()]) if (k.startsWith(prefix)) mem.delete(k)
  bump()
  const s = ss(); if (!s) return
  try {
    const drop: string[] = []
    for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k && k.startsWith(PAGE_STATE_PREFIX + prefix)) drop.push(k) }
    for (const k of drop) s.removeItem(k)
  } catch { /* storage unavailable */ }
}

// ── Sensitive lists (owner, 2026-11-27) ──────────────────────────────────────
// Parent contacts and the safety contacts / outside addresses. Memory only, and
// readable only through readSensitive(), which the screens render from directly:
// no component keeps its own copy, so a purge empties mounted screens as well.
//   - a role or backup-admin change, or a removal, purges that team's lists;
//   - a failed check purges all of the account's lists and keeps them shut (a
//     retry that is still running does not reopen them) until a live check passes;
//   - while shut nothing can be stored, so a request that was already in flight
//     cannot put a list back.
export type LiveAccess = { team: number; sig: string; member: boolean; adult: boolean; admin: boolean }
type Need = 'member' | 'adult' | 'admin'

// First match wins. The roster (names every member can read) is there for a
// student who may message parents without seeing an address.
const NEEDS: [string, Need][] = [
  ['parents:contacts', 'adult'],
  ['parents:', 'member'],
  ['settings:safety:isContact', 'member'],
  ['settings:safety:seen', 'member'],
  ['settings:safety:', 'admin'],
]
const needOf = (name: string): Need | null => NEEDS.find(([p]) => name.startsWith(p))?.[1] ?? null

const access = new Map<string, LiveAccess>()
let checkedUser: string | null = null // a live check has passed for this account
let failedUser: string | null = null // the newest live check failed for this account
let version = 0
const listeners = new Set<() => void>()
function bump() { version++; for (const l of [...listeners]) l() }
export const sensitiveVersion = () => version
export function subscribeSensitive(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l) } }

function resetSensitiveAccess() {
  access.clear(); checkedUser = null; failedUser = null
  bump()
}

function purge(userId: string, team: number | null) {
  const prefix = team === null ? `${userId}:` : `${userId}:${team}:`
  for (const k of [...mem.keys()]) {
    if (!k.startsWith(prefix)) continue
    if (needOf(k.slice(k.indexOf(':', userId.length + 1) + 1))) mem.delete(k)
  }
}

/** The newest live check for this account passed. */
export function liveCheckPassed(userId: string): boolean {
  return memOwner === userId && checkedUser === userId && failedUser !== userId
}

/** May this list be shown or stored? Only after a live check, at the level it needs. */
export function sensitiveAllowed(userId: string | null, team: number | null, name: string): boolean {
  const need = needOf(name)
  if (!userId || !team || !need || !liveCheckPassed(userId)) return false
  return !!access.get(`${userId}:${team}`)?.[need]
}

export function readSensitive<T>(userId: string | null, team: number | null, name: string, empty: T): T {
  if (!sensitiveAllowed(userId, team, name)) return empty
  const k = fullKey(userId!, team!, name)
  return mem.has(k) ? (mem.get(k) as T) : empty
}

export function writeSensitive(userId: string | null, team: number | null, name: string, v: unknown): void {
  if (!sensitiveAllowed(userId, team, name)) return
  mem.set(fullKey(userId!, team!, name), v)
  bump()
}

/** A live membership check answered with every membership the account has. */
export function noteLiveMemberships(userId: string, rows: LiveAccess[]): void {
  if (memOwner !== userId) return // signed out, or another account, meanwhile
  let changed = !liveCheckPassed(userId)
  failedUser = null
  checkedUser = userId
  const now = new Map(rows.map((r) => [`${userId}:${r.team}`, r]))
  for (const [k, old] of [...access]) {
    if (now.get(k)?.sig === old.sig) continue
    purge(userId, old.team)
    access.delete(k)
    changed = true
  }
  for (const [k, r] of now) { if (!access.has(k)) changed = true; access.set(k, r) }
  if (changed) bump()
}

/** A live check failed (the membership check, or a list's own query). */
export function noteLiveCheckFailed(userId: string): void {
  if (memOwner !== userId) return
  failedUser = userId
  purge(userId, null)
  bump()
}
