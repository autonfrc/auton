import { hubColumns, lastSpan } from '../../components/competition/HubTools'

describe('Competition hub columns (feature controls, 202)', () => {
  it('keeps the approved layouts with every tool on', () => {
    expect(hubColumns('event', 1440, 3)).toBe(3)
    expect(hubColumns('more', 1440, 4)).toBe(4)
    expect(hubColumns('more', 1440, 5)).toBe(3)
    expect(hubColumns('more', 390, 5)).toBe(2)
    expect(hubColumns('setup', 1440, 2)).toBe(2)
    expect(hubColumns('event', 390, 3)).toBe(1)
  })
  it('never has more columns than cards, so nothing leaves an empty column', () => {
    for (const tier of ['event', 'more', 'setup'] as const)
      for (const w of [360, 390, 1024, 1440])
        for (let n = 1; n <= 5; n++) {
          const cols = hubColumns(tier, w, n)
          expect(cols).toBeLessThanOrEqual(n)
          // the last row is always full: cards plus the last card's extra span fill whole rows
          expect((n - 1 + lastSpan(cols, n)) % cols).toBe(0)
        }
    expect(hubColumns('event', 1440, 2)).toBe(2)
    expect(hubColumns('setup', 1440, 1)).toBe(1)
    expect(hubColumns('more', 1440, 1)).toBe(1)
  })
})
