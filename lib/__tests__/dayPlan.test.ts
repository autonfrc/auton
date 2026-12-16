import {
  axisRange, layoutUnits, clock, conflictsFor, dateInZone, dayChip, daysBetween, layoutLane, minutesInZone,
  nowAndNext, parseClock, peopleSummary, personDay, scoutingWindows, stationOf, zonedToIso,
  type MatchLite, type PlanBlock,
} from '../dayPlan'

const TZ = 'America/New_York'

describe('event time', () => {
  it('converts local times to UTC and back, across a DST change', () => {
    expect(zonedToIso('2026-03-28', 9 * 60 + 15, TZ)).toBe('2026-03-28T13:15:00.000Z') // EDT
    expect(zonedToIso('2026-01-10', 9 * 60, TZ)).toBe('2026-01-10T14:00:00.000Z')      // EST
    expect(minutesInZone('2026-03-28T13:15:00Z', TZ)).toBe(555)
    expect(dateInZone('2026-03-29T02:00:00Z', TZ)).toBe('2026-03-28')
  })
  it('parses typed times and refuses nonsense', () => {
    expect(parseClock('9:30')).toBe(570)
    expect(parseClock('0930')).toBe(570)
    expect(parseClock('13:05')).toBe(785)
    expect(parseClock('9')).toBe(540)
    expect(parseClock('25:00')).toBeNull()
    expect(parseClock('9:75')).toBeNull()
    expect(parseClock('soon')).toBeNull()
    expect(clock(785)).toBe('13:05')
  })
  it('lists event days and labels them', () => {
    expect(daysBetween('2026-03-26', '2026-03-28')).toEqual(['2026-03-26', '2026-03-27', '2026-03-28'])
    expect(dayChip('2026-03-28')).toBe('SAT 3/28')
  })
})

describe('lane layout', () => {
  const opts = { axisStart: 420, pxPerMin: 1.2, minHeight: 40, gap: 2 }
  it('puts overlapping blocks side by side with matching widths', () => {
    const out = layoutLane([
      { id: 'a', start: 600, end: 720 },
      { id: 'b', start: 630, end: 660 },
      { id: 'c', start: 640, end: 700 },
      { id: 'd', start: 800, end: 860 },
    ], opts)
    const by = Object.fromEntries(out.map((p) => [p.id, p]))
    expect(by.a.cols).toBe(3); expect(by.b.cols).toBe(3); expect(by.c.cols).toBe(3)
    expect(new Set([by.a.col, by.b.col, by.c.col]).size).toBe(3)
    expect(by.d).toMatchObject({ col: 0, cols: 1 })
  })
  it('gives a 15-minute block a readable height and moves the next one aside instead of under it', () => {
    const out = layoutLane([
      { id: 'short', start: 600, end: 615 },   // 18 px of time, drawn 40 px
      { id: 'next', start: 615, end: 660 },    // starts where the short one ends
    ], opts)
    const s = out.find((p) => p.id === 'short')!, n = out.find((p) => p.id === 'next')!
    expect(s.height).toBe(40)
    expect(s.cols).toBe(2); expect(n.cols).toBe(2); expect(s.col).not.toBe(n.col)
  })
  it('never lets two boxes in one column overlap', () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ id: `x${i}`, start: 480 + ((i * 37) % 480), end: 480 + ((i * 37) % 480) + 15 + (i % 4) * 20 }))
    const out = layoutLane(items, opts)
    for (const a of out) for (const b of out) {
      if (a === b || a.col !== b.col) continue
      const overlap = a.top < b.top + b.height && b.top < a.top + a.height
      expect(overlap).toBe(false)
    }
  })
  it('lets a block widen into free columns to its right', () => {
    const out = layoutLane([
      { id: 'long', start: 465, end: 660 },   // 7:45-11:00
      { id: 'a', start: 540, end: 555 },      // three short ones at 9:00
      { id: 'b', start: 550, end: 565 },
      { id: 'c', start: 552, end: 567 },
      { id: 'late', start: 645, end: 660 },   // 10:45, nothing beside it
    ], opts)
    const by = Object.fromEntries(out.map((p) => [p.id, p]))
    expect(by.long.span).toBe(1)
    expect(by.late.col).toBe(1); expect(by.late.span).toBe(3)
    for (const p of out) expect(p.col + p.span).toBeLessThanOrEqual(p.cols)
  })
  it('runs the axis from the first block to the last, no empty hours', () => {
    expect(axisRange([])).toEqual({ start: 540, end: 1020 })
    expect(axisRange([{ start: 395, end: 1140 }])).toEqual({ start: 360, end: 1140 })
    expect(axisRange([{ start: 600, end: 630 }, { start: 840, end: 845 }])).toEqual({ start: 600, end: 900 })
    expect(axisRange([{ start: 600, end: 610 }])).toEqual({ start: 600, end: 660 })
  })
})

describe('people', () => {
  it('shows at most two first names, then a count', () => {
    expect(peopleSummary([])).toBe('')
    expect(peopleSummary(['Noah Kim'])).toBe('Noah')
    expect(peopleSummary(['Noah Kim', 'Hannah Park', 'Diego Alvarez', 'A B', 'C D', 'E F', 'G H'])).toBe('Noah, Hannah +5')
    expect(peopleSummary(['Maximiliana-Alexandrina Featherstonehaugh-Worthington'])).toBe('Maximiliana-Alexandrina')
  })
})

describe('a person\'s day', () => {
  const block = (o: Partial<PlanBlock>): PlanBlock => ({
    id: 'b', team_number: 999999, event_key: '2026vabla', day: '2026-03-28', grp: 'pit', title: 'Shift', location: 'Pit 42', note: null,
    starts_at: '2026-03-28T15:00:00Z', ends_at: '2026-03-28T18:00:00Z', people: [], ...o,
  })
  const m30: MatchLite = { key: 'qm30', label: 'Q30', time: Date.parse('2026-03-28T15:16:00Z') / 1000, red: ['frc1', 'frc2468', 'frc3'], blue: ['frc4', 'frc5', 'frc6'] }
  const m39: MatchLite = { key: 'qm39', label: 'Q39', time: Date.parse('2026-03-28T17:20:00Z') / 1000, red: ['frc7', 'frc8', 'frc9'], blue: ['frc10', 'frc999999', 'frc11'] }
  const names = (id: string) => ({ u1: 'Zoe Thompson', u2: 'Isabella Rossi', u3: 'Priya Raman' } as Record<string, string>)[id] ?? ''

  it('includes my blocks, whole-team blocks, my scouting and our matches, in order', () => {
    const items = personDay({
      userId: 'u1', teamNumber: 999999, day: '2026-03-28', tz: TZ, names,
      blocks: [
        block({ id: 'mine', people: ['u1', 'u2', 'u3'] }),
        block({ id: 'lunch', grp: 'team', title: 'Lunch', starts_at: '2026-03-28T16:00:00Z', ends_at: '2026-03-28T16:45:00Z' }),
        block({ id: 'notmine', people: ['u2'] }),
        block({ id: 'otherday', day: '2026-03-27', people: ['u1'] }),
      ],
      assignments: [{ match_key: 'qm30', scout_id: 'u1', target_team: 2468 }, { match_key: 'qm30', scout_id: 'u2', target_team: 1 }],
      matches: [m30, m39],
    })
    expect(items.map((i) => i.id)).toEqual(['mine', 'scout:qm30:2468', 'lunch', 'match:qm39'])
    expect(items[0].detail).toBe('Pit 42 · with Isabella, Priya')
    expect(items[1]).toMatchObject({ title: 'Scout Q30', detail: 'Red 2 · Team 2468', station: 'Red 2' })
    expect(items[3]).toMatchObject({ title: 'Our match Q39', detail: 'Blue 2' })
  })
  it('finds what is on now and next', () => {
    const items = personDay({ userId: 'u1', teamNumber: 999999, day: '2026-03-28', tz: TZ, blocks: [block({ people: ['u1'] })], assignments: [{ match_key: 'qm30', scout_id: 'u1', target_team: 2468 }], matches: [m30] })
    const r = nowAndNext(items, Date.parse('2026-03-28T15:10:00Z'))
    expect(r.now.map((i) => i.id)).toEqual(['b'])
    expect(r.next?.id).toBe('scout:qm30:2468')
    expect(stationOf(m39, 999999)).toBe('Blue 2')
  })
  it('flags a person booked twice', () => {
    const c = conflictsFor({
      blockId: 'b', start: Date.parse('2026-03-28T15:00:00Z'), end: Date.parse('2026-03-28T18:00:00Z'), people: ['u1', 'u2'],
      blocks: [block({ id: 'b', people: ['u1'] }), block({ id: 'other', title: 'Impact interview', people: ['u2'], starts_at: '2026-03-28T16:00:00Z', ends_at: '2026-03-28T16:20:00Z' })],
      assignments: [{ match_key: 'qm30', scout_id: 'u1', target_team: 2468 }], matches: [m30],
    })
    expect(c.map((x) => `${x.userId}:${x.what}`)).toEqual(['u1:scouting Q30', 'u2:Impact interview'])
  })
  it('groups scouting assignments into windows', () => {
    const w = scoutingWindows([{ match_key: 'qm30', scout_id: 'u1', target_team: 1 }, { match_key: 'qm39', scout_id: 'u2', target_team: 2 }], [m30, m39], '2026-03-28', TZ)
    expect(w).toHaveLength(2)
    expect(w[0]).toMatchObject({ first: 'Q30', last: 'Q30', scouts: 1 })
  })
})

describe('layoutUnits', () => {
  const opts = { axisStart: 600, pxPerMin: 100 / 60, minHeight: 28, rowHeight: 28 }
  it('draws a lone block at its time, never shorter than the minimum', () => {
    const [u] = layoutUnits([{ id: 'a', start: 630, end: 640 }], opts)
    expect(u.kind).toBe('single')
    expect(u.top).toBeCloseTo(50)
    expect(u.height).toBe(28)
  })
  it('groups overlapping blocks, one row each at its own time, never side by side', () => {
    const out = layoutUnits([
      { id: 'swap', start: 600, end: 660 },
      { id: 'battery', start: 630, end: 645 },
      { id: 'reinsp', start: 640, end: 655 },
    ], opts)
    expect(out).toHaveLength(1)
    const g = out[0]
    if (g.kind !== 'group') throw new Error('expected a group')
    expect(g.rows.map((r) => r.item.id)).toEqual(['swap', 'battery', 'reinsp'])
    expect(g.rows[0].long).toBe(true)
    expect(g.rows[1].y).toBeCloseTo(50)
    // 10:40 would be 66.7px, but the row above ends at 78: pushed down, never overlapping
    expect(g.rows[2].y).toBeCloseTo(78)
    // the group grows to fit its rows
    expect(g.height).toBeGreaterThanOrEqual(78 + 28)
  })
  it('keeps blocks that only touch apart, and pulls a block under a grown group into it', () => {
    const apart = layoutUnits([{ id: 'a', start: 600, end: 630 }, { id: 'b', start: 640, end: 670 }], opts)
    expect(apart.map((u) => u.kind)).toEqual(['single', 'single'])
    const pulled = layoutUnits([
      { id: 'a', start: 600, end: 610 }, { id: 'b', start: 602, end: 612 }, { id: 'c', start: 604, end: 614 },
      { id: 'd', start: 640, end: 650 }, // 66px down: under the grown group (3 rows = 84px + pad)
    ], opts)
    expect(pulled).toHaveLength(1)
  })
})
