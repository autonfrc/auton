/** @jest-environment jsdom */
// A SUBMIT that said "Not saved" may still have reached this device or the server. The next
// SUBMIT of the same form (a corrected version, same client_id) must replace it, never leave
// the first answers in place while saying it was saved (owner, 2026-12-01).
type Row = { client_id: string; scout_id: string; data: unknown }
type Ent = { client_id: string; user_id: string; saved_at: number; status: string; data: unknown; replace?: boolean }
const mockS = {
  db: new Map<string, Ent>(), // the device's queue store
  server: new Map<string, Row>(), // scouting_entries, by client_id
  updates: 0,
  /** Next upsert: stored, then the answer is lost ('lost'), or held until release() ('hold'). */
  next: null as null | 'lost' | 'hold' | 'refuse',
  release: null as null | (() => void),
  updateFinds: true,
}
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }))
jest.mock('../authStorage', () => ({ dropSecretsExcept: () => true, keepSecret: () => false, readSecret: () => null, readStoredSessionRaw: () => JSON.stringify({ user: { id: 'u1' } }) }))
jest.mock('../kv', () => ({ kv: { get: () => null, set() {}, remove() {}, keys: () => [] }, sessionKv: {} }))
jest.mock('../supabase', () => {
  const upsert = (row: Row) => ({
    select: async () => {
      const mode = mockS.next; mockS.next = null
      if (mode === 'refuse') return { data: null, error: { code: 'P0001', message: 'Content not allowed' } }
      if (mode === 'hold') await new Promise<void>((r) => { mockS.release = r })
      const isNew = !mockS.server.has(row.client_id)
      if (isNew) mockS.server.set(row.client_id, { client_id: row.client_id, scout_id: row.scout_id, data: row.data })
      if (mode === 'lost') return { data: null, error: { message: 'Failed to fetch' } }
      return { data: isNew ? [{ client_id: row.client_id }] : [], error: null }
    },
  })
  const update = (patch: { data: unknown }) => {
    const f: Record<string, string> = {}
    const q = {
      eq: (k: string, v: string) => { f[k] = v; return q },
      select: async () => {
        mockS.updates++
        const r = mockS.server.get(f.client_id)
        if (!mockS.updateFinds || !r || r.scout_id !== f.scout_id) return { data: [], error: null }
        r.data = patch.data
        return { data: [{ client_id: r.client_id }], error: null }
      },
    }
    return q
  }
  return { supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) }, from: () => ({ upsert, update }) } }
})
jest.mock('../offline/network', () => ({ isKnownOffline: () => false, whenNetworkKnown: async () => {}, onReconnect: () => () => {}, onForeground: () => () => {} }))
jest.mock('../offline/hmacSha256', () => ({ canSign: () => false, hmacSha256: async () => new Uint8Array() }))
// The device store (IndexedDB on the web, MMKV on phones): each call answers after a tick.
jest.mock('../offline/deviceDb', () => {
  const tick = () => Promise.resolve()
  return {
    dbAllOk: async () => { await tick(); return { ok: true, value: [...mockS.db.values()] } },
    dbAll: async () => { await tick(); return [...mockS.db.values()] },
    dbPut: async (_s: string, k: string, v: Ent) => { await tick(); mockS.db.set(k, v); return true },
    dbDelete: async (_s: string, ks: string[]) => { await tick(); for (const k of ks) mockS.db.delete(k) },
    dbUpdateIf: async (_s: string, k: string, when: (c: Ent | null) => boolean, v: Ent | null) => {
      await tick()
      if (!when(mockS.db.get(k) ?? null)) return
      if (v === null) mockS.db.delete(k); else mockS.db.set(k, v)
    },
  }
})
jest.mock('../offline/store', () => ({ isNetworkError: (e: { message?: string }) => /Failed to fetch/.test(e?.message ?? ''), QUERY_PATIENCE_MS: 8000 }))
import { enqueue, queuedFor, uploadQueue, wasUploaded, type QueuedEntry } from '../offline/queue'

const v = (savedAt: number, data: unknown, replace = false) => ({
  client_id: 'c1', user_id: 'u1', scout_id: 'u1', kind: 'own', saved_at: savedAt, status: 'waiting', data,
  ...(replace ? { replace: true } : {}),
}) as unknown as QueuedEntry
const serverData = () => mockS.server.get('c1')?.data
beforeEach(() => {
  mockS.db.clear(); mockS.server.clear(); mockS.updates = 0; mockS.next = null; mockS.release = null; mockS.updateFinds = true
  localStorage.clear()
})

it('this device: the earlier version reached the server with its answer lost; the corrected one replaces it and the queue empties', async () => {
  await enqueue(v(1, { auto: 1 }))
  mockS.next = 'lost'
  expect((await uploadQueue()).offline).toBe(true)
  expect(serverData()).toEqual({ auto: 1 })
  await enqueue(v(2, { auto: 3 }, true))
  expect((await queuedFor('u1')).map((e) => e.saved_at)).toEqual([2]) // one entry: the corrected one
  await uploadQueue()
  expect([serverData(), mockS.server.size, (await queuedFor('u1')).length, wasUploaded('c1', 2)]).toEqual([{ auto: 3 }, 1, 0, true])
})

it('a corrected version saved while the earlier one is being uploaded stays, and goes up next', async () => {
  await enqueue(v(1, { auto: 1 }))
  mockS.next = 'hold'
  const first = uploadQueue()
  await new Promise((r) => setTimeout(r, 0))
  await enqueue(v(2, { auto: 3 }, true))
  mockS.release!()
  await first
  // The earlier answers are up; the corrected ones are not yet, and are not called uploaded.
  expect([serverData(), wasUploaded('c1', 2), (await queuedFor('u1')).map((e) => e.saved_at)]).toEqual([{ auto: 1 }, false, [2]])
  await uploadQueue()
  expect([serverData(), wasUploaded('c1', 2), (await queuedFor('u1')).length]).toEqual([{ auto: 3 }, true, 0])
})

it('a refusal for the earlier version does not overwrite the corrected one saved meanwhile', async () => {
  await enqueue(v(1, { note: 'bad' }))
  mockS.next = 'hold'
  const first = uploadQueue()
  await new Promise((r) => setTimeout(r, 0))
  mockS.next = null
  await enqueue(v(2, { note: 'fixed' }, true))
  // The held request ends refused (as if the server said no to the first answers).
  mockS.server.clear()
  mockS.release!()
  await first
  const q = await queuedFor('u1')
  expect(q.map((e) => [e.saved_at, e.status, e.data])).toEqual([[2, 'waiting', { note: 'fixed' }]])
})

it('a plain retry of an entry already on the server changes nothing there (a lead’s edit stays)', async () => {
  mockS.server.set('c1', { client_id: 'c1', scout_id: 'u1', data: { edited: 'by lead' } })
  await enqueue(v(1, { auto: 1 }))
  await uploadQueue()
  expect([serverData(), mockS.updates]).toEqual([{ edited: 'by lead' }, 0])
})

it('a corrected version that cannot replace the stored one is never called saved', async () => {
  mockS.server.set('c1', { client_id: 'c1', scout_id: 'u1', data: { auto: 1 } })
  mockS.updateFinds = false
  await enqueue(v(2, { auto: 3 }, true))
  await uploadQueue()
  const q = await queuedFor('u1')
  expect([wasUploaded('c1', 2), q.map((e) => e.status)]).toEqual([false, ['refused']])
})
