/** @jest-environment jsdom */
// Saving a scouting entry on this phone (lib/offline/queue.ts): a slow, lost or missing
// database never loses it, and it is never called saved or uploaded when it isn't.
const mockS: { db: Map<string, { client_id: string; user_id: string; saved_at: number }>; ok: { put: boolean; read: boolean }; user: string; onRead: () => void } =
  { db: new Map(), ok: { put: true, read: true }, user: 'u1', onRead: () => {} }
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }))
jest.mock('../authStorage', () => ({ dropSecretsExcept: () => true, keepSecret: () => false, readSecret: () => null, readStoredSessionRaw: () => JSON.stringify({ user: { id: mockS.user } }) }))
jest.mock('../kv', () => ({ kv: { get: () => null, set() {}, remove() {}, keys: () => [] }, sessionKv: {} }))
jest.mock('../supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) }, from: () => ({ upsert: () => ({ select: async () => ({ data: [{}], error: null }) }) }) } }))
jest.mock('../offline/network', () => ({ isKnownOffline: () => (globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine === false, whenNetworkKnown: async () => {}, onReconnect: () => () => {}, onForeground: () => () => {} }))
jest.mock('../offline/hmacSha256', () => ({ canSign: () => false, hmacSha256: async () => new Uint8Array() }))
jest.mock('../offline/deviceDb', () => ({
  dbAllOk: async () => { if (!mockS.ok.read) return { ok: false, value: [] }; const value = [...mockS.db.values()]; await Promise.resolve(); mockS.onRead(); return { ok: true, value } }, // read before a sign-out
  dbAll: async () => (mockS.ok.read ? [...mockS.db.values()] : []),
  dbPut: async (_s: string, k: string, v: { client_id: string; user_id: string; saved_at: number }) => { if (mockS.ok.put) mockS.db.set(k, v); return mockS.ok.put },
  dbDelete: async (_s: string, ks: string[]) => { for (const k of ks) mockS.db.delete(k) },
  dbUpdateIf: async (_s: string, k: string, when: (c: unknown) => boolean, v: { client_id: string; user_id: string; saved_at: number } | null) => {
    if (!when(mockS.db.get(k) ?? null)) return
    if (v === null) mockS.db.delete(k); else mockS.db.set(k, v)
  },
}))
jest.mock('../offline/store', () => ({ isNetworkError: () => true, QUERY_PATIENCE_MS: 8000 }))
import { enqueue, queuedFor, removeQueued, uploadQueue, wasUploaded, type QueuedEntry } from '../offline/queue'

const e = (id: string) => ({ client_id: id, user_id: 'u1', kind: 'own', saved_at: 1, status: 'waiting' }) as QueuedEntry
const backup = () => (JSON.parse(localStorage.getItem('auton:oq:u1:queue') ?? '[]') as QueuedEntry[]).map((x) => x.client_id)
beforeEach(() => { mockS.db.clear(); mockS.ok = { put: true, read: true }; mockS.user = 'u1'; mockS.onRead = () => {}; localStorage.clear(); jest.restoreAllMocks() })

it.each([['a database that never answers', false, false], ['the save not answered, the next read answered', false, true], ['the save answered, the next read not', true, false], ['all well', true, true]])('%s: kept, and still there to upload', async (_n, put, read) => {
  mockS.ok = { put, read }
  expect(await enqueue(e('a'))).toBe(true)
  expect(backup()).toEqual(['a'])
  mockS.ok = { put: true, read: true }
  expect((await queuedFor('u1')).map((x) => x.client_id)).toEqual(['a'])
  expect(wasUploaded('a')).toBe(false)
})
it('no storage takes it: says so', async () => {
  mockS.ok = { put: false, read: false }
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
  expect(await enqueue(e('b'))).toBe(false)
})
it('a second entry keeps the first one that only the backup holds', async () => {
  mockS.ok = { put: false, read: false }; await enqueue(e('a'))
  mockS.ok = { put: true, read: true }; await enqueue(e('b'))
  expect(backup().sort()).toEqual(['a', 'b'])
})
it('a removed entry does not come back from the backup', async () => {
  await enqueue(e('a')); await removeQueued('u1', ['a'])
  expect([(await queuedFor('u1')).length, backup()]).toEqual([0, []])
})
it('signed out while the save is finishing: the backup stays empty', async () => {
  mockS.onRead = () => { mockS.user = 'nobody'; mockS.db.clear(); localStorage.clear() }
  await enqueue(e('a'))
  expect([backup(), Object.keys(localStorage)]).toEqual([[], []])
})
it('uploaded means the server took it', async () => {
  await enqueue(e('c')); await uploadQueue()
  expect([wasUploaded('c'), (await queuedFor('u1')).length]).toEqual([true, 0])
})
