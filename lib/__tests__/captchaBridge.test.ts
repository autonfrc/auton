import { buildCaptchaHtml, isAllowedCaptchaNavigation, makeNonce, parseCaptchaMessage } from '../captchaBridge'

const N = 'abc123'
const msg = (o: object) => JSON.stringify({ n: N, ...o })

describe('captcha WebView page', () => {
  it('loads only Turnstile and carries the nonce and site key', () => {
    const html = buildCaptchaHtml('1x00000000000000000000BB', N)
    expect(html).toContain("default-src 'none'")
    expect(html).toContain("script-src 'unsafe-inline' https://challenges.cloudflare.com")
    expect(html).toContain('frame-src https://challenges.cloudflare.com')
    expect(html).toContain('"1x00000000000000000000BB"')
    expect(html).toContain('"abc123"')
    // No other origins anywhere in the page.
    const origins = html.match(/https?:\/\/[a-z0-9.-]+/gi) ?? []
    expect(new Set(origins)).toEqual(new Set(['https://challenges.cloudflare.com']))
  })

  it('refuses a site key or nonce that could break out of the script', () => {
    expect(() => buildCaptchaHtml('a"; alert(1); "', N)).toThrow()
    expect(() => buildCaptchaHtml('ok', '</script>')).toThrow()
    expect(() => buildCaptchaHtml('', N)).toThrow()
  })
})

describe('captcha WebView messages', () => {
  it('accepts the known shapes with the right nonce', () => {
    expect(parseCaptchaMessage(msg({ type: 'token', token: 'XXXX.DUMMY.TOKEN.XXXX' }), N)).toEqual({ type: 'token', token: 'XXXX.DUMMY.TOKEN.XXXX' })
    expect(parseCaptchaMessage(msg({ type: 'error', code: '110200' }), N)).toEqual({ type: 'error', code: '110200' })
    expect(parseCaptchaMessage(msg({ type: 'expired' }), N)).toEqual({ type: 'expired' })
    expect(parseCaptchaMessage(msg({ type: 'timeout' }), N)).toEqual({ type: 'timeout' })
    expect(parseCaptchaMessage(msg({ type: 'loadfail' }), N)).toEqual({ type: 'loadfail' })
    expect(parseCaptchaMessage(msg({ type: 'size', height: 65.4 }), N)).toEqual({ type: 'size', height: 65 })
  })

  it('drops messages without this instance\'s nonce (e.g. from another frame)', () => {
    expect(parseCaptchaMessage(JSON.stringify({ type: 'token', token: 'abc' }), N)).toBeNull()
    expect(parseCaptchaMessage(JSON.stringify({ n: 'other', type: 'token', token: 'abc' }), N)).toBeNull()
  })

  it('drops malformed, oversized and unknown messages', () => {
    expect(parseCaptchaMessage('not json', N)).toBeNull()
    expect(parseCaptchaMessage(42 as unknown, N)).toBeNull()
    expect(parseCaptchaMessage(msg({ type: 'navigate', url: 'https://evil.example' }), N)).toBeNull()
    expect(parseCaptchaMessage(msg({ type: 'token', token: '' }), N)).toBeNull()
    expect(parseCaptchaMessage(msg({ type: 'token', token: 'a b<script>' }), N)).toBeNull()
    expect(parseCaptchaMessage(msg({ type: 'token', token: 'a'.repeat(5000) }), N)).toBeNull()
    expect(parseCaptchaMessage(msg({ type: 'size', height: 'tall' }), N)).toBeNull()
  })

  it('clamps the reported height and trims error codes', () => {
    expect(parseCaptchaMessage(msg({ type: 'size', height: 99999 }), N)).toEqual({ type: 'size', height: 600 })
    expect(parseCaptchaMessage(msg({ type: 'size', height: -5 }), N)).toEqual({ type: 'size', height: 0 })
    expect(parseCaptchaMessage(msg({ type: 'error', code: 'x'.repeat(100) }), N)).toEqual({ type: 'error', code: 'x'.repeat(16) })
  })
})

describe('captcha WebView navigation', () => {
  it('allows only the inline document and about: frames', () => {
    expect(isAllowedCaptchaNavigation('https://autonfrc.com')).toBe(true)
    expect(isAllowedCaptchaNavigation('https://autonfrc.com/')).toBe(true)
    expect(isAllowedCaptchaNavigation('about:blank')).toBe(true)
    expect(isAllowedCaptchaNavigation('about:srcdoc')).toBe(true)
    expect(isAllowedCaptchaNavigation('https://autonfrc.com/login')).toBe(false)
    expect(isAllowedCaptchaNavigation('https://www.cloudflare.com/privacypolicy/')).toBe(false)
    expect(isAllowedCaptchaNavigation('https://autonfrc.com.evil.example/')).toBe(false)
    expect(isAllowedCaptchaNavigation('file:///data/data/com.autonfrc.app/')).toBe(false)
    expect(isAllowedCaptchaNavigation('intent://x#Intent;end')).toBe(false)
    expect(isAllowedCaptchaNavigation('auton://team/home')).toBe(false)
    // A top frame may never go to Turnstile itself (a help or privacy link).
    expect(isAllowedCaptchaNavigation('https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x')).toBe(false)
  })

  it('lets only Turnstile load in a sub-frame (iOS asks about frames too)', () => {
    expect(isAllowedCaptchaNavigation('https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x', false)).toBe(true)
    expect(isAllowedCaptchaNavigation('https://challenges.cloudflare.com.evil.example/', false)).toBe(false)
    expect(isAllowedCaptchaNavigation('https://evil.example/', false)).toBe(false)
  })
})

describe('captcha nonce', () => {
  it('is 36 hex characters from the given random source', () => {
    const n = makeNonce((k) => new Uint8Array(k).fill(171))
    expect(n).toBe('ab'.repeat(18))
    expect(n).toMatch(/^[0-9a-f]{36}$/)
  })
})
