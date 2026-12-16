// Team join codes (student and mentor codes), owner 2026-11-18.
//
// New codes use characters that can't be mistaken for each other: no 0/O/Q,
// 1/I/L, 5/S, 8/B, 2/Z or U/V (22 characters, 9 long: 22^9 = 1.2e12 codes,
// more than the old 31^8, so guessing doesn't get easier). Codes made before then may still contain one of them
// (the test teams' codes did; 4456's never did), so what a person types is
// compared in one canonical form: case and spaces ignored, O read as 0, I and
// L as 1, S as 5 and B as 8. The database stores codes in that same form
// (migration 174), so either form of a look-alike matches.

/** Characters for new codes (same as public.new_join_code, migration 174). */
export const JOIN_CODE_CHARSET = 'ACDEFGHJKMNPRTWXY34679'
/** Length of new codes. */
export const JOIN_CODE_LENGTH = 9

/** The form a code is compared (and stored) in. Mirrors public.join_code_canon (migration 174). */
export function canonJoinCode(raw: string): string {
  return raw
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/S/g, '5')
    .replace(/B/g, '8')
}

/** A new random code (rejection sampling, so every character is equally likely). */
export function generateJoinCode(length = JOIN_CODE_LENGTH): string {
  const n = JOIN_CODE_CHARSET.length
  const limit = 256 - (256 % n)
  const out: string[] = []
  while (out.length < length) {
    const bytes = new Uint8Array(length * 2)
    crypto.getRandomValues(bytes)
    for (const b of bytes) {
      if (b < limit) { out.push(JOIN_CODE_CHARSET[b % n]); if (out.length === length) break }
    }
  }
  return out.join('')
}
