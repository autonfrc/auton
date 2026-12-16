import { topPercent } from '../topPercent'

describe('topPercent', () => {
  it('never goes below Top 1%', () => {
    expect(topPercent(0.999)).toBe('Top 1%')
    expect(topPercent(1)).toBe('Top 1%')
  })
  it('rounds like before otherwise', () => {
    expect(topPercent(0.96)).toBe('Top 4%')
    expect(topPercent(0.5)).toBe('Top 50%')
  })
})
