import { matchTitle } from '../matchLabel'

it('names a match for a title', () => {
  expect(matchTitle('2026casnf_qm12')).toBe('Match 12')
  expect(matchTitle('2026casnf_sf3m1')).toBe('Semifinal 3')
  expect(matchTitle('2026casnf_f1m2')).toBe('Final 2')
  expect(matchTitle('free_1733700000000')).toBe('Free Scout')
})
