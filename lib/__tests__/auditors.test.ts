jest.mock('../supabase', () => ({ supabase: { rpc: jest.fn(), from: jest.fn(), functions: { invoke: jest.fn() } } }))
import { supabase } from '../supabase'
import {
  auditorError, formatAuditorCode, inviteState, normalizeAuditorCode, redeemAuditorInvite, createAuditorInvite,
  myAuditorTeam, UNSEND_NOTICE, auditorNotice, teamAuditorCount, listArchive,
} from '../auditors'

const rpc = supabase.rpc as unknown as jest.Mock

describe('auditor codes', () => {
  it('normalizes what people type', () => {
    expect(normalizeAuditorCode(' abcde-fghjk ')).toBe('ABCDEFGHJK')
    expect(normalizeAuditorCode('ab cd')).toBe('ABCD')
  })
  it('formats ten characters in two groups', () => {
    expect(formatAuditorCode('ABCDEFGHJK')).toBe('ABCDE-FGHJK')
    expect(formatAuditorCode('abc')).toBe('ABC')
  })
  it('redeem sends the normalized code', async () => {
    rpc.mockResolvedValueOnce({ data: { ok: true, team_number: 3301 }, error: null })
    const r = await redeemAuditorInvite('abcde-fghjk', true)
    expect(rpc).toHaveBeenLastCalledWith('redeem_auditor_invite', { p_code: 'ABCDEFGHJK', p_adult: true })
    expect(r).toEqual({ ok: true, team_number: 3301 })
  })
})

describe('errors', () => {
  it('maps known codes to fixed sentences', () => {
    expect(auditorError('limit')).toMatch(/at most 2 auditors/)
    expect(auditorError('on_a_team')).toMatch(/separate account/)
  })
  it('never shows server text', () => {
    expect(auditorError('ERROR: relation x does not exist')).toBe("That didn't work. Try again.")
    expect(auditorError(undefined)).toBe("That didn't work. Try again.")
  })
  it('a transport error is a generic failure', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'secret detail' } })
    const r = await createAuditorInvite(1)
    expect(r).toEqual({ ok: false, error: 'failed' })
  })
  it('an RPC refusal keeps its code', async () => {
    rpc.mockResolvedValueOnce({ data: { ok: false, error: 'too_many_invites' }, error: null })
    expect(await createAuditorInvite(1)).toEqual({ ok: false, error: 'too_many_invites' })
  })
})

describe('invite state', () => {
  const base = { id: 'i', created_at: '2026-12-01T00:00:00Z', expires_at: '2026-12-08T00:00:00Z', used_at: null, revoked_at: null }
  const now = Date.parse('2026-12-05T00:00:00Z')
  it('open, used, revoked, expired', () => {
    expect(inviteState(base, now)).toBe('open')
    expect(inviteState({ ...base, used_at: '2026-12-02T00:00:00Z' }, now)).toBe('used')
    expect(inviteState({ ...base, revoked_at: '2026-12-02T00:00:00Z' }, now)).toBe('revoked')
    expect(inviteState(base, Date.parse('2026-12-09T00:00:00Z'))).toBe('expired')
  })
})

describe('my team', () => {
  it('null when not an auditor', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null })
    expect(await myAuditorTeam()).toBeNull()
  })
  it('the team when an auditor', async () => {
    rpc.mockResolvedValueOnce({ data: { team_number: 3301, team_name: 'A' }, error: null })
    expect(await myAuditorTeam()).toEqual({ team_number: 3301, team_name: 'A' })
  })
})

it('the unsend notice is the owner\'s wording', () => {
  expect(UNSEND_NOTICE).toBe('Your team admin can still see unsent messages.')
})

describe('the auditor notice in chat', () => {
  it('names the number of auditors, and shows nothing without one', () => {
    expect(auditorNotice(1)).toBe("This team's chat can be reviewed by 1 auditor.")
    expect(auditorNotice(2)).toBe("This team's chat can be reviewed by 2 auditors.")
    expect(auditorNotice(0)).toBeNull()
    expect(auditorNotice(null)).toBeNull()
  })
  it('an unknown count is null', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } })
    expect(await teamAuditorCount(1)).toBeNull()
  })
})

describe('the archive list', () => {
  const invoke = supabase.functions.invoke as unknown as jest.Mock
  it('pages on both cursor values', async () => {
    invoke.mockResolvedValueOnce({ data: { rows: [] }, error: null })
    await listArchive(3301, { archived_at: '2026-12-01T00:00:00Z', id: 'r1' })
    expect(invoke).toHaveBeenLastCalledWith('message-archive', {
      body: { team_number: 3301, before: '2026-12-01T00:00:00Z', before_id: 'r1', limit: 50 },
    })
  })
  it('a failure is one fixed sentence', async () => {
    invoke.mockResolvedValueOnce({ data: null, error: { message: 'secret detail' } })
    await expect(listArchive(3301)).rejects.toThrow("Couldn't load the archive.")
  })
})
