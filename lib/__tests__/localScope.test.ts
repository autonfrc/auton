jest.mock('react-native', () => ({ Platform: { OS: 'web' } }))
// The web session reader over lib/kv (in-memory MMKV under Jest).
jest.mock('../authStorage', () => jest.requireActual('../authStorage.web'))
import { readLocalScope } from '../localScope'
import { kv } from '../kv'

function withStorage(entries: [string, string][], fn: () => void) {
  for (const k of kv.keys()) kv.remove(k)
  for (const [k, v] of entries) kv.set(k, v)
  try { fn() } finally { for (const k of kv.keys()) kv.remove(k) }
}

const AUTH = 'sb-yourprojectref-auth-token'
const LIVE = Math.floor(Date.now() / 1000) + 3600
const session = (id: string, expires_at = LIVE) => JSON.stringify({ user: { id }, expires_at })

describe('readLocalScope', () => {
  it('returns the stored user id and team number', () => {
    withStorage([[AUTH, session('u-1')], ['auton:currentTeamNumber', '999999']], () => {
      expect(readLocalScope()).toEqual({ userId: 'u-1', teamNumber: 999999 })
    })
  })
  it('returns null without a session, a team, or with bad data', () => {
    withStorage([['auton:currentTeamNumber', '4456']], () => expect(readLocalScope()).toBeNull())
    withStorage([[AUTH, session('u-1')]], () => expect(readLocalScope()).toBeNull())
    withStorage([[AUTH, '{not json'], ['auton:currentTeamNumber', '4456']], () => expect(readLocalScope()).toBeNull())
    withStorage([[AUTH, session('u-1')], ['auton:currentTeamNumber', 'abc']], () => expect(readLocalScope()).toBeNull())
  })
  it('ignores a stored session whose access token has expired (it may have lapsed)', () => {
    withStorage([[AUTH, session('u-1', Math.floor(Date.now() / 1000) - 60)], ['auton:currentTeamNumber', '4456']], () => expect(readLocalScope()).toBeNull())
    withStorage([[AUTH, JSON.stringify({ user: { id: 'u-1' } })], ['auton:currentTeamNumber', '4456']], () => expect(readLocalScope()).toBeNull())
  })
})
