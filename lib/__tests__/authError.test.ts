import { BLOCKED_REQUEST_MESSAGE, OFFLINE_MESSAGE, networkFailureMessage } from '../authError'

function setOnline(value: boolean | undefined) {
  Object.defineProperty(globalThis, 'navigator', {
    value: value === undefined ? undefined : { onLine: value },
    configurable: true,
    writable: true,
  })
}

describe('networkFailureMessage', () => {
  afterEach(() => setOnline(true))

  it('returns null for no error and for ordinary server-authored errors', () => {
    setOnline(true)
    expect(networkFailureMessage(null)).toBeNull()
    expect(networkFailureMessage(undefined)).toBeNull()
    expect(networkFailureMessage({ name: 'AuthApiError', message: 'Invalid login credentials' })).toBeNull()
    expect(networkFailureMessage({ name: 'AuthApiError', message: 'Email not confirmed' })).toBeNull()
    expect(networkFailureMessage({ name: 'AuthApiError', message: 'captcha protection: request disallowed' })).toBeNull()
  })

  it('maps a browser fetch failure to the blocked-request message when online', () => {
    setOnline(true)
    expect(networkFailureMessage(new TypeError('Failed to fetch'))).toBe(BLOCKED_REQUEST_MESSAGE)
    expect(networkFailureMessage({ name: 'AuthRetryableFetchError', message: 'Failed to fetch' })).toBe(BLOCKED_REQUEST_MESSAGE)
    expect(networkFailureMessage({ name: 'Error', message: 'Load failed' })).toBe(BLOCKED_REQUEST_MESSAGE)
    expect(networkFailureMessage({ message: 'NetworkError when attempting to fetch resource.' })).toBe(BLOCKED_REQUEST_MESSAGE)
  })

  it('says offline when the browser reports no connection', () => {
    setOnline(false)
    expect(networkFailureMessage(new TypeError('Failed to fetch'))).toBe(OFFLINE_MESSAGE)
    expect(networkFailureMessage({ name: 'AuthRetryableFetchError', message: 'Failed to fetch' })).toBe(OFFLINE_MESSAGE)
  })

  it('does not call an ordinary error offline just because the device is', () => {
    setOnline(false)
    expect(networkFailureMessage({ name: 'AuthApiError', message: 'Invalid login credentials' })).toBeNull()
  })

  it('falls back to the blocked-request message where navigator does not exist', () => {
    setOnline(undefined)
    expect(networkFailureMessage(new TypeError('Failed to fetch'))).toBe(BLOCKED_REQUEST_MESSAGE)
  })

  it('never returns the raw error string', () => {
    setOnline(true)
    for (const raw of ['Failed to fetch', 'Load failed', 'TypeError: Failed to fetch']) {
      expect(networkFailureMessage({ message: raw })).not.toContain(raw)
    }
  })
})
