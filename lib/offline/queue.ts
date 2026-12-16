import { useEffect, useState } from 'react'
import { Platform } from 'react-native'
import { supabase } from '../supabase'
import { isNetworkError, QUERY_PATIENCE_MS } from './store'
import { dbAll, dbAllOk, dbDelete, dbPut, dbUpdateIf } from './deviceDb'
import { isKnownOffline, onForeground, onReconnect } from './network'
import { onQueueChange, queueChanged } from './queueBase'
import { mayKeepFor, storedUserId } from './owner'
export { clearQueueExcept } from './queueBase'

// Offline scouting, phase 2 (owner, 2026-11-25; docs/plans/offline-scouting.md
// section 2): every scouting entry is saved on the device FIRST, then
// uploaded. Each entry has a client_id (made when the form opens), and the
// table holds it as a unique key (migration 185), so a retry after a lost
// answer, or the same entry arriving by QR through a lead, is stored once.
//
// Uploads run when the app is opened or comes back to the front, when the
// browser says it is online, every 30 seconds while anything waits, and from
// UPLOAD NOW. They need a live session (a real sign-in, refreshed): the
// offline scouting sign-in never uploads. An entry the server refuses for a
// reason other than the network stays, marked, so nothing is silently lost.
//
// Stored: the device store "queue" (IndexedDB on the web, MMKV on native, lib/offline/deviceDb), plus on the web a small backup copy in localStorage
// (auton:oq:<user>:queue) in case one of them is cleared (iOS under storage
// pressure). Only the scout's own entries and, on a lead's phone, entries
// scanned by QR. Removed when uploaded, when the person deletes them (Sign Out
// asks), or when a DIFFERENT account signs in on this browser.

const IS_WEB = Platform.OS === 'web'

export type QueuedEntry = {
  client_id: string
  /** Who saved it on this device (the queue's owner). */
  user_id: string
  /** 'own': this person scouted it; 'import': scanned from a scout's phone (leads). */
  kind: 'own' | 'import'
  team_number: number
  season: number
  event_key: string
  match_key: string
  target_team: number
  scout_id: string
  data: Record<string, unknown>
  scout_mode: string
  form_version_id: string | null
  /** The answers' JSON text exactly as signed (QR hand-off; lib/offline/signing.ts). */
  d?: string
  /** HMAC by the scout's own key; null when the phone had no key yet. */
  sig?: string | null
  saved_at: number
  status: 'waiting' | 'conflict' | 'refused'
  note?: string
  /**
   * A corrected version: an earlier SUBMIT of the same form said "Not saved", yet may still
   * have reached this device or the server under the same client_id. Uploading it replaces
   * that copy's answers (owner, 2026-12-01: never keep the first one silently).
   */
  replace?: boolean
}

/**
 * A cryptographically random v4 UUID (owner, 2026-12-01: never Math.random). The browser's
 * Web Crypto where it exists; on phones (Hermes has none) expo-crypto, which uses the
 * platform's secure generator. With neither it throws rather than make a guessable id.
 */
export function newClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('expo-crypto') as typeof import('expo-crypto')).randomUUID()
}

// ── Change notifications (one shared list per page, lib/offline/queueBase.ts) ─
const changed = queueChanged

const backupKey = (userId: string) => `auton:oq:${userId}:queue`

/** Sign Out: the backup goes at once, with nothing to wait for (lib/deviceSignOut.ts). */
export function dropBackup(userId: string): void {
  if (IS_WEB) try { localStorage.removeItem(backupKey(userId)); localStorage.removeItem(scannedKey(userId)) } catch { /* unavailable */ }
}

// A lead's last upload of scanned entries (counts and a time only), so the Scout
// page can say they went up after the queue has emptied (owner, 2026-12-08).
// Same key family as the backup: kept for this account only (cacheHygiene).
const scannedKey = (userId: string) => `auton:oq:${userId}:scanned`
export type ScannedUpload = { uploaded: number; already: number; at: number }
export function lastScannedUpload(userId: string): ScannedUpload | null {
  if (!IS_WEB) return null
  try {
    const v = JSON.parse(localStorage.getItem(scannedKey(userId)) ?? 'null')
    return v && typeof v.uploaded === 'number' && typeof v.already === 'number' && typeof v.at === 'number' ? v : null
  } catch { return null }
}
function noteScannedUpload(userId: string, uploaded: number, already: number) {
  if (!IS_WEB || !mayKeepFor(userId) || uploaded + already === 0) return
  try { localStorage.setItem(scannedKey(userId), JSON.stringify({ uploaded, already, at: Date.now() })) } catch { /* storage full */ }
}
/** How many entries the backup holds: the answer when the database doesn't give one. */
export const backupCount = (userId: string): number => readBackup(userId).length

function readBackup(userId: string): QueuedEntry[] {
  if (!IS_WEB) return []
  try { const v = JSON.parse(localStorage.getItem(backupKey(userId)) ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}
function writeBackup(userId: string, items: QueuedEntry[]) {
  if (!IS_WEB) return
  try {
    if (items.length) localStorage.setItem(backupKey(userId), JSON.stringify(items))
    else localStorage.removeItem(backupKey(userId))
  } catch { /* storage full or unavailable: IndexedDB still has them */ }
}

async function allItems(): Promise<QueuedEntry[]> {
  return dbAll<QueuedEntry>('queue')
}

/** This person's queue, oldest first; restores entries only the backup still has. */
export async function queuedFor(userId: string): Promise<QueuedEntry[]> {
  const inDb = (await allItems()).filter((e) => e.user_id === userId)
  const have = new Set(inDb.map((e) => e.client_id))
  const lost = readBackup(userId).filter((e) => !have.has(e.client_id))
  if (lost.length && storedUserId() === userId) for (const e of lost) await dbPut('queue', e.client_id, e)
  return [...inDb, ...lost].sort((a, b) => a.saved_at - b.saved_at)
}

async function syncBackup(userId: string) {
  const r = await dbAllOk<QueuedEntry>('queue')
  if (!r.ok) return // no answer: the backup may be the only copy there is
  if (!mayKeepFor(userId)) return // signed out while it was read: nothing is written back
  const inDb = r.value.filter((e) => e.user_id === userId)
  const have = new Set(inDb.map((e) => e.client_id))
  // A row the database doesn't have stays: only a removal takes it out (removeQueued).
  writeBackup(userId, [...inDb, ...readBackup(userId).filter((e) => !have.has(e.client_id))])
}

let askedPersist = false
/** false: not saved (signed out meanwhile, or no storage took it). */
export async function enqueue(e: QueuedEntry): Promise<boolean> {
  if (!mayKeepFor(e.user_id)) return false
  // Ask the browser not to clear this site's storage under pressure (plan section 4).
  if (IS_WEB && !askedPersist) { askedPersist = true; try { void navigator.storage?.persist?.() } catch { /* not supported */ } }
  const put = await dbPut('queue', e.client_id, e)
  // The backup copy (web) holds it when the database doesn't.
  if (!mayKeepFor(e.user_id)) { await dbDelete('queue', [e.client_id]); return false }
  writeBackup(e.user_id, [...readBackup(e.user_id).filter((x) => x.client_id !== e.client_id), e])
  const held = readBackup(e.user_id).some((x) => x.client_id === e.client_id)
  if (IS_WEB && put) await syncBackup(e.user_id).catch(() => {})
  changed()
  return put || held
}

export async function removeQueued(userId: string, clientIds: string[]): Promise<void> {
  if (!clientIds.length) return
  // The backup first, or queuedFor() could restore an entry from it in between.
  writeBackup(userId, readBackup(userId).filter((x) => !clientIds.includes(x.client_id)))
  await dbDelete('queue', clientIds)
  writeBackup(userId, readBackup(userId).filter((x) => !clientIds.includes(x.client_id)))
  changed()
}

/** The same entry AND the same version (a corrected one saved meanwhile has a later saved_at). */
const sameVersion = (x: QueuedEntry | undefined, e: QueuedEntry) => !!x && x.client_id === e.client_id && x.saved_at === e.saved_at

/** After an upload: removes the entry only while it is still the version that was sent. */
async function removeSent(userId: string, e: QueuedEntry): Promise<void> {
  writeBackup(userId, readBackup(userId).filter((x) => !sameVersion(x, e)))
  await dbUpdateIf<QueuedEntry>('queue', e.client_id, (cur) => sameVersion(cur ?? undefined, e), null)
  writeBackup(userId, readBackup(userId).filter((x) => !sameVersion(x, e)))
  changed()
}

async function setStatus(userId: string, e: QueuedEntry, status: QueuedEntry['status'], note: string) {
  // An answer that arrives after a sign-out must not put the deleted entry back.
  if (storedUserId() !== userId) return
  const next = { ...e, status, note }
  // Only on the version that was sent: never over a corrected one saved meanwhile.
  const backupHasIt = readBackup(userId).some((x) => sameVersion(x, e))
  await dbUpdateIf<QueuedEntry>('queue', e.client_id, (cur) => (cur ? sameVersion(cur, e) : backupHasIt), next)
  writeBackup(userId, readBackup(userId).map((x) => (sameVersion(x, e) ? next : x)))
}

/** The signed-in person chose to delete their waiting entries (Sign Out). */
export async function deleteQueue(userId: string): Promise<void> {
  const ids = (await queuedFor(userId)).map((e) => e.client_id)
  await removeQueued(userId, ids)
}

// ── Upload ───────────────────────────────────────────────────────────────────
export type UploadResult = { uploaded: number; already: number; problems: number; offline: boolean }
let running: Promise<UploadResult> | null = null
/** Entries the server took from this page (client_id -> that version's saved_at). Missing from the queue is not taken. */
const taken = new Map<string, number>()
/** savedAt: that version exactly (a corrected entry counts as uploaded only once its own answers are). */
export const wasUploaded = (clientId: string, savedAt?: number): boolean =>
  taken.has(clientId) && (savedAt === undefined || taken.get(clientId) === savedAt)

/** stored: this version's answers are on the server now (inserted, or replaced for a corrected one). */
async function send(e: QueuedEntry): Promise<{ error: unknown; stored: boolean }> {
  const { data, error } = await supabase.from('scouting_entries').upsert({
    team_number: e.team_number, season: e.season, event_key: e.event_key, match_key: e.match_key,
    target_team: e.target_team, scout_id: e.scout_id, data: e.data, scout_mode: e.scout_mode,
    ...(e.form_version_id ? { form_version_id: e.form_version_id } : {}), client_id: e.client_id,
  }, { onConflict: 'scout_id,client_id', ignoreDuplicates: true }).select('client_id')
  if (error) return { error, stored: false }
  if ((data ?? []).length) return { error: null, stored: true }
  // Already there under this client_id. A plain retry: the same answers, nothing to do (and
  // a lead's later edit is never overwritten). A corrected version: its answers replace them.
  if (!e.replace) return { error: null, stored: false }
  const u = await supabase.from('scouting_entries').update({ data: e.data })
    .eq('scout_id', e.scout_id).eq('client_id', e.client_id).select('client_id')
  if (u.error) return { error: u.error, stored: false }
  if (!(u.data ?? []).length) return { error: { code: 'not_replaced', message: 'The earlier version could not be replaced.' }, stored: false }
  return { error: null, stored: true }
}

/** Uploads this person's waiting entries now (one run at a time). */
/** force: the person asked (UPLOAD NOW, Sign Out), so try even when the browser says it is offline. */
export function uploadQueue(force = false): Promise<UploadResult> {
  // Offline: the entry is already saved. Asking for the session (or joining a forced try)
  // would hold the form for up to 30 s of refresh retries on an expired token.
  if (!force && isKnownOffline()) return Promise.resolve({ uploaded: 0, already: 0, problems: 0, offline: true })
  if (!running) running = doUpload().finally(() => { running = null })
  return running
}

async function doUpload(): Promise<UploadResult> {
  const res: UploadResult = { uploaded: 0, already: 0, problems: 0, offline: false }
  // A live session only (refreshed by supabase-js); never the offline sign-in.
  const session = (await supabase.auth.getSession()).data.session
  if (!session) { res.offline = true; return res }
  const userId = session.user.id
  const items = (await queuedFor(userId)).filter((e) => e.status === 'waiting')
  if (!items.length) return res

  // The scout's own entries: one request each, de-duplicated by client_id.
  for (const e of items.filter((x) => x.kind === 'own')) {
    const { stored, error } = await send(e)
    if (error) {
      if (isNetworkError(error)) { res.offline = true; break }
      if ((error as { code?: string }).code === '23505') {
        await setStatus(userId, e, 'conflict', 'You already have an entry for this match and team; this copy was not uploaded.')
      } else {
        await setStatus(userId, e, 'refused', 'The server did not accept this entry.')
      }
      res.problems++
      continue
    }
    if (stored) res.uploaded++; else res.already++
    taken.set(e.client_id, e.saved_at)
    // A corrected version saved while this one was on its way stays, for the next run.
    await removeSent(userId, e)
  }

  // Entries scanned by QR (leads): one call, kept as their original scout's.
  const imports = items.filter((x) => x.kind === 'import')
  let scannedUp = 0, scannedAlready = 0
  if (imports.length && !res.offline) {
    for (let i = 0; i < imports.length; i += 200) {
      const batch = imports.slice(i, i + 200)
      const { data, error } = await supabase.rpc('import_scouting_entries', {
        p_entries: batch.map((e) => ({
          client_id: e.client_id, scout_id: e.scout_id, team_number: e.team_number, season: e.season, event_key: e.event_key,
          match_key: e.match_key, target_team: e.target_team, d: e.d ?? JSON.stringify(e.data), sig: e.sig ?? null,
          scout_mode: e.scout_mode, form_version_id: e.form_version_id,
        })),
      })
      if (error) { if (isNetworkError(error)) { res.offline = true; break } res.problems += batch.length; continue }
      const r = data as { ok: boolean; added?: number; already?: number; refused?: number; error?: string }
      if (!r?.ok) { res.problems += batch.length; continue }
      res.uploaded += r.added ?? 0
      res.already += r.already ?? 0
      res.problems += r.refused ?? 0
      scannedUp += r.added ?? 0; scannedAlready += r.already ?? 0
      await removeQueued(userId, batch.map((e) => e.client_id))
    }
    noteScannedUpload(userId, scannedUp, scannedAlready)
  }
  changed()
  return res
}

// ── Running it in the background ────────────────────────────────────────────
let started = false
/** Starts the upload triggers once per page load / app start (web and native). */
export function startUploadRunner(): void {
  if (started) return
  started = true
  const go = () => { void uploadQueue() }
  // Back online (browser event / NetInfo) and back to the front (tab / app).
  onReconnect(go)
  onForeground(go)
  setInterval(async () => {
    const s = (await supabase.auth.getSession()).data.session
    if (s && (await queuedFor(s.user.id)).some((e) => e.status === 'waiting')) go()
  }, 30_000)
  setTimeout(go, 2000)
}

/** This person's queue, kept current on the page. */
export function useUploadQueue(userId: string | null): { items: QueuedEntry[]; waiting: number; refresh: () => void } {
  const [items, setItems] = useState<QueuedEntry[]>([])
  useEffect(() => {
    if (!userId) { setItems([]); return }
    let live = true
    const load = () => { queuedFor(userId).then((x) => { if (live) setItems(x) }) }
    load()
    const off = onQueueChange(load)
    return () => { live = false; off() }
  }, [userId])
  return { items, waiting: items.filter((e) => e.status === 'waiting').length, refresh: () => changed() }
}
