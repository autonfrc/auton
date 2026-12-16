// lib/pageStateStore.ts: what survives an auth change (shared computers).
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }))
let mockUser = 'userA'
jest.mock('../authStorage', () => ({ dropSecretsExcept: () => true, keepSecret: () => false, readSecret: () => null, readStoredSessionRaw: () => JSON.stringify({ user: { id: mockUser } }) }))

class MemoryStorage {
  private m = new Map<string, string>()
  get length() { return this.m.size }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
  keys() { return [...this.m.keys()] }
}

const session = new MemoryStorage()
;(globalThis as any).window = { sessionStorage: session }

import {
  clearForeignPageState, clearTeamPageState, fullKey, getMemOwner, mem, remember, scrollMem, ssRead,
} from '../pageStateStore'

beforeEach(() => {
  mockUser = 'userA'
  clearForeignPageState(null)
  for (const k of session.keys()) session.removeItem(k)
})

describe('page state store', () => {
  it('keeps memory and the persisted copy for the signed-in user', () => {
    clearForeignPageState('userA')
    remember(fullKey('userA', 4456, 'roster:members'), 'userA', [{ id: 1 }], true)
    expect(ssRead(fullKey('userA', 4456, 'roster:members'))).toEqual([{ id: 1 }])
    clearForeignPageState('userA')
    expect(mem.has(fullKey('userA', 4456, 'roster:members'))).toBe(true)
    expect(session.getItem('auton:ss:userA:4456:roster:members')).not.toBeNull()
  })

  it('clears everything on sign-out', () => {
    clearForeignPageState('userA')
    remember(fullKey('userA', 4456, 'projects:projects'), 'userA', [1, 2], true)
    scrollMem.set(fullKey('userA', 4456, 'scroll:/projects'), 300)
    clearForeignPageState(null)
    expect(mem.size).toBe(0)
    expect(scrollMem.size).toBe(0)
    expect(session.keys().filter(k => k.startsWith('auton:ss:'))).toEqual([])
    expect(getMemOwner()).toBeNull()
  })

  it('drops another user\'s entries when a different user signs in', () => {
    clearForeignPageState('userA')
    remember(fullKey('userA', 4456, 'files:files'), 'userA', ['a'], true)
    session.setItem('unrelated', 'x')
    clearForeignPageState('userB')
    expect(mem.size).toBe(0)
    expect(session.getItem('auton:ss:userA:4456:files:files')).toBeNull()
    expect(session.getItem('unrelated')).toBe('x')
  })

  it('a value stored for one user is never served to another', () => {
    clearForeignPageState('userA')
    remember(fullKey('userA', 4456, 'x'), 'userA', 1, false)
    // A write for userB (after an auth change the purge has not yet seen)
    // starts a fresh store instead of mixing.
    mockUser = 'userB' // userB is the one signed in now
    remember(fullKey('userB', 4456, 'y'), 'userB', 2, false)
    expect(mem.has(fullKey('userA', 4456, 'x'))).toBe(false)
    expect(getMemOwner()).toBe('userB')
  })

  it('clears one team (leave, season rollover, wipe)', () => {
    clearForeignPageState('userA')
    remember(fullKey('userA', 4456, 'a'), 'userA', 1, true)
    remember(fullKey('userA', 999999, 'a'), 'userA', 2, true)
    clearTeamPageState('userA', 4456)
    expect(mem.has(fullKey('userA', 4456, 'a'))).toBe(false)
    expect(mem.has(fullKey('userA', 999999, 'a'))).toBe(true)
    expect(session.getItem('auton:ss:userA:4456:a')).toBeNull()
    expect(session.getItem('auton:ss:userA:999999:a')).not.toBeNull()
  })

  it('round-trips expanded-row sets through sessionStorage', () => {
    clearForeignPageState('userA')
    remember(fullKey('userA', 4456, 'buildlog:expanded'), 'userA', new Set(['p1', 'p2']), true)
    const back = ssRead<Set<string>>(fullKey('userA', 4456, 'buildlog:expanded'))
    expect(back instanceof Set).toBe(true)
    expect([...back!]).toEqual(['p1', 'p2'])
  })
})
