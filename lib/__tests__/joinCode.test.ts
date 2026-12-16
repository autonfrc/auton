import { JOIN_CODE_CHARSET, JOIN_CODE_LENGTH, canonJoinCode, generateJoinCode } from '../joinCode'

describe('join codes', () => {
  it('new codes use no look-alike characters', () => {
    expect(JOIN_CODE_CHARSET).not.toMatch(/[0OQ1IL5S8B2ZUV]/)
    expect(JOIN_CODE_CHARSET.length).toBe(22)
    expect(JOIN_CODE_LENGTH).toBe(9)
    // Guessing doesn't get easier than the old 31^8.
    expect(Math.pow(22, 9)).toBeGreaterThan(Math.pow(31, 8))
    for (let i = 0; i < 200; i++) {
      const c = generateJoinCode()
      expect(c).toMatch(/^[ACDEFGHJKMNPRTWXY34679]{9}$/)
      expect(canonJoinCode(c)).toBe(c)
    }
  })
  it('either form of a look-alike compares the same', () => {
    expect(canonJoinCode('s8ob-il 2')).toBe(canonJoinCode('58 08-1 1 2'))
    expect(canonJoinCode('ab cd')).toBe('A8CD')
    expect(canonJoinCode('O0Il1S5B8')).toBe('001115588')
  })
  it('leaves an unambiguous code unchanged, ignoring case and spaces', () => {
    expect(canonJoinCode(' xk7p qr2m ')).toBe('XK7PQR2M')
  })
})
