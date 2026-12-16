// lib/windowScroll.ts: one version for everyone (owner, 2026-11-15). The flag
// alone decides; the old ?wscroll URL switch is ignored and its stored key
// deleted.
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }))
jest.mock('../pageState', () => ({ usePageScope: () => ({ userId: null, team: null }) }))
jest.mock('../pageStateStore', () => ({ fullKey: () => '', getMemOwner: () => null, scrollMem: new Map() }))

class MemoryStorage {
  private m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
}

const local = new MemoryStorage()
const win: any = { localStorage: local, location: { search: '' } }
;(globalThis as any).window = win

import { WINDOW_SCROLL } from '../flags'
import { OLD_OVERRIDE_KEY, windowScrollWanted } from '../windowScroll'

describe('window scrolling', () => {
  beforeEach(() => { local.removeItem(OLD_OVERRIDE_KEY); win.location.search = '' })

  it('is on for everyone', () => {
    expect(WINDOW_SCROLL).toBe('on')
    expect(windowScrollWanted()).toBe(true)
  })

  it('ignores the removed ?wscroll switch', () => {
    win.location.search = '?wscroll=off'
    expect(windowScrollWanted()).toBe(WINDOW_SCROLL === 'on')
    expect(local.getItem(OLD_OVERRIDE_KEY)).toBeNull()
  })

  it('deletes a value a browser stored with the old switch', () => {
    local.setItem(OLD_OVERRIDE_KEY, 'off')
    expect(windowScrollWanted()).toBe(WINDOW_SCROLL === 'on')
    expect(local.getItem(OLD_OVERRIDE_KEY)).toBeNull()
  })
})
