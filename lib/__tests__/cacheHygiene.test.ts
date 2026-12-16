jest.mock('react-native', () => ({ Platform: { OS: 'web' } }))
jest.mock('../authStorage', () => ({ dropSecretsExcept: () => true, keepSecret: () => false, readSecret: () => null, readStoredSessionRaw: () => null }))
import { cacheKeysToRemove } from '../cacheHygiene'

const KEYS = [
  'auton:dc:userA:4456:meetings', 'auton:dc:userB:4456:meetings', 'auton:lr:userA:ch1', 'auton:lr:userB:ch1',
  'auton:currentTeamNumber', 'auton:access:4456', 'auton:role:4456', 'auton:cc:4456', 'auton:lbc:4456',
  'auton:sk:roster', 'auton:selectedEventKey', 'auton:kiosk', 'auton:cacheOwner', 'sb-x-auth-token', 'other',
]

describe('cacheKeysToRemove', () => {
  it('removes every AUTON cache entry when nobody is signed in, keeping the kiosk token', () => {
    const gone = cacheKeysToRemove(KEYS, null, 'userA')
    expect(gone).toEqual(KEYS.filter(k => k.startsWith('auton:') && k !== 'auton:kiosk' && k !== 'auton:cacheOwner'))
  })
  it('keeps the signed-in owner\'s entries and removes other users\' ones', () => {
    expect(cacheKeysToRemove(KEYS, 'userA', 'userA').sort()).toEqual(['auton:dc:userB:4456:meetings', 'auton:lr:userB:ch1'])
  })
  it('removes the unkeyed entries too when the cache was last owned by someone else', () => {
    const gone = cacheKeysToRemove(KEYS, 'userA', 'userB')
    expect(gone).toContain('auton:currentTeamNumber')
    expect(gone).toContain('auton:access:4456')
    expect(gone).toContain('auton:dc:userB:4456:meetings')
    expect(gone).not.toContain('auton:dc:userA:4456:meetings')
    expect(gone).not.toContain('auton:kiosk')
    expect(gone).not.toContain('sb-x-auth-token')
    expect(gone).not.toContain('other')
  })
})

describe('offline scouting queue backup (auton:oq:)', () => {
  const keys = ['auton:oq:u1:queue', 'auton:dc:u1:4456:meetings', 'auton:currentTeamNumber']
  it('survives a sign-out nobody chose, so a lead can still take the entries by QR', () => {
    expect(cacheKeysToRemove(keys, null, 'u1')).toEqual(['auton:dc:u1:4456:meetings', 'auton:currentTeamNumber'])
  })
  it('goes when a different account signs in', () => {
    expect(cacheKeysToRemove(keys, 'u2', 'u1')).toContain('auton:oq:u1:queue')
  })
  it('stays for the same account', () => {
    expect(cacheKeysToRemove(keys, 'u1', 'u1')).not.toContain('auton:oq:u1:queue')
  })
})
