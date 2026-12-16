const mockUpdate = jest.fn()
jest.mock('../supabase', () => ({
  supabase: { from: () => ({ update: (v: unknown) => { mockUpdate(v); const q: any = { eq: () => q, is: () => q, select: () => mockResult() }; return q } }) },
}))
let mockRows: { id: string }[] | null = [{ id: 'm1' }]
let mockErr: unknown = null
const mockResult = () => Promise.resolve({ data: mockRows, error: mockErr })

import { extendMeeting, extendedEndsAt, meetingCloseTime } from '../meetingExtend'

const H = 3600_000
const base = { id: 'm1', closed_at: null, started_at: null as string | null }

describe('meetingCloseTime', () => {
  it('is the end time when there is one', () => {
    expect(meetingCloseTime({ ...base, starts_at: '2026-12-10T22:00:00Z', ends_at: '2026-12-11T00:00:00Z' }))
      .toBe(Date.parse('2026-12-11T00:00:00Z'))
  })
  it('is 6 hours after the later of start and Start press with no end', () => {
    expect(meetingCloseTime({ ...base, starts_at: '2026-12-10T22:00:00Z', ends_at: null, started_at: '2026-12-10T23:00:00Z' }))
      .toBe(Date.parse('2026-12-10T23:00:00Z') + 6 * H)
  })
})

describe('extendedEndsAt', () => {
  const m = { ...base, starts_at: '2026-12-10T22:00:00Z', ends_at: '2026-12-11T00:00:00Z' }
  it('adds to the scheduled end while it is ahead', () => {
    expect(extendedEndsAt(m, 30, Date.parse('2026-12-10T23:00:00Z'))).toBe('2026-12-11T00:30:00.000Z')
  })
  it('adds to now once the end has passed but the meeting is still open', () => {
    expect(extendedEndsAt(m, 60, Date.parse('2026-12-11T00:20:00Z'))).toBe('2026-12-11T01:20:00.000Z')
  })
  it('extends a meeting with no end time from its 6-hour close', () => {
    expect(extendedEndsAt({ ...base, starts_at: '2026-12-10T22:00:00Z', ends_at: null }, 30, Date.parse('2026-12-10T23:00:00Z')))
      .toBe('2026-12-11T04:30:00.000Z')
  })
})

describe('extendMeeting', () => {
  const m = { ...base, starts_at: '2020-01-01T00:00:00Z', ends_at: '2099-01-01T00:00:00Z' }
  beforeEach(() => { mockUpdate.mockClear(); mockRows = [{ id: 'm1' }]; mockErr = null })
  it('updates ends_at only', async () => {
    const r = await extendMeeting(m, 30)
    expect(r).toEqual({ ok: true, endsAt: '2099-01-01T00:30:00.000Z' })
    expect(mockUpdate).toHaveBeenCalledWith({ ends_at: '2099-01-01T00:30:00.000Z' })
  })
  it('refuses a closed meeting without a request', async () => {
    const r = await extendMeeting({ ...m, closed_at: '2026-12-10T00:00:00Z' }, 30)
    expect(r.ok).toBe(false)
    expect(mockUpdate).not.toHaveBeenCalled()
  })
  it('reports a meeting that closed meanwhile (no row updated)', async () => {
    mockRows = []
    expect(await extendMeeting(m, 60)).toEqual({ ok: false, error: 'This meeting has already ended.' })
  })
  it('never shows a raw database error', async () => {
    mockErr = { message: 'permission denied for table meetings' }
    expect(await extendMeeting(m, 60)).toEqual({ ok: false, error: 'Could not extend the meeting. Try again.' })
  })
})
