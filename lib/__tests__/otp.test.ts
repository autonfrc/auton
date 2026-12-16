import { normalizeOtp, isCompleteOtp, isAcceptableOtp, otpErrorMessage, OTP_LENGTH } from '../otp'

describe('email codes', () => {
  it('keeps digits only, so a pasted code with spaces or text works', () => {
    expect(normalizeOtp('123 456')).toBe('123456')
    expect(normalizeOtp('Your code: 654-321')).toBe('654321')
    expect(normalizeOtp('123456789')).toBe('12345678')
    expect(normalizeOtp('abc')).toBe('')
  })
  it('is complete only at exactly six digits', () => {
    expect(OTP_LENGTH).toBe(6)
    expect(isCompleteOtp('123456')).toBe(true)
    expect(isCompleteOtp('12345')).toBe(false)
    expect(isCompleteOtp('12345a')).toBe(false)
    expect(isAcceptableOtp('12345678')).toBe(true)
    expect(isAcceptableOtp('123456789')).toBe(false)
  })
  it('explains a wrong or expired code without the raw Auth text', () => {
    const m = otpErrorMessage({ status: 403, code: 'otp_expired', message: 'Token has expired or is invalid' })
    expect(m).toMatch(/wrong or has expired/)
    expect(m).not.toMatch(/Token/)
  })
  it('explains rate limits', () => {
    expect(otpErrorMessage({ status: 429, message: 'For security purposes, you can only request this after 52 seconds.' })).toMatch(/Too many tries/)
    expect(otpErrorMessage({ code: 'over_email_send_rate_limit', message: 'x' })).toMatch(/Too many tries/)
  })
})

// Moved from confirmLink.test.ts when /auth/confirm was removed (2026-11-24):
// email links must never be spent on load (school link scanners open every
// link), so codes are verified only by EmailCodeStep, never on mount, and no
// screen asks Auth to put a link in a sign-up or reset email.
declare const require: (m: string) => any
declare const __dirname: string
const fsx = require('fs') as { readFileSync(f: string, e: string): string; readdirSync(d: string, o: { withFileTypes: true }): { name: string; isDirectory(): boolean }[] }
const pathx = require('path') as { join(...p: string[]): string; sep: string }
const ROOTX = pathx.join(__dirname, '..', '..')
function srcFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of fsx.readdirSync(dir, { withFileTypes: true })) {
    const p = pathx.join(dir, e.name)
    if (e.isDirectory()) { if (!['__tests__', 'node_modules'].includes(e.name)) out.push(...srcFiles(p)) }
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p)
  }
  return out
}

describe('email codes, not links', () => {
  const all = ['app', 'components', 'lib', 'shared'].flatMap(d => srcFiles(pathx.join(ROOTX, d)))
  it('codes are verified only by EmailCodeStep, from its verify function', () => {
    const users = all.filter(f => /verifyOtp\(/.test(fsx.readFileSync(f, 'utf8')))
    expect(users.map(f => f.slice(ROOTX.length + 1).split(pathx.sep).join('/'))).toEqual(['components/ui/EmailCodeStep.tsx'])
    const step = fsx.readFileSync(users[0], 'utf8')
    expect(step).not.toContain('token_hash')
    expect(step.split('verifyOtp(').length - 1).toBe(1)
    const fn = step.slice(step.indexOf('async function verify('), step.indexOf('function onChange('))
    expect(fn).toContain('verifyOtp(')
  })
  it('reset and resend calls pass no redirect, and nothing links to a confirm page', () => {
    for (const f of all) {
      const src = fsx.readFileSync(f, 'utf8')
      expect(src).not.toMatch(/resetPasswordForEmail\([^)]*redirectTo/s)
      expect(src).not.toMatch(/emailRedirectTo\s*:/)
      expect(src).not.toMatch(/\/auth\/confirm/)
    }
  })
})
