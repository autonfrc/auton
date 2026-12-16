import { homeScreenHintKind } from '../homeScreenHint'
import { cacheKeysToRemove } from '../cacheHygiene'
import { HOME_SCREEN_HINT_KEY } from '../homeScreenHint'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const IPAD_AS_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

describe('homeScreenHintKind', () => {
  it('shows iPhone steps in a Safari tab', () => {
    expect(homeScreenHintKind({ ua: IPHONE, maxTouchPoints: 5, standalone: false })).toBe('ios')
  })
  it('treats an iPad reporting as a Mac with touch as iOS', () => {
    expect(homeScreenHintKind({ ua: IPAD_AS_MAC, maxTouchPoints: 5, standalone: false })).toBe('ios')
  })
  it('shows Android steps in a Chrome tab', () => {
    expect(homeScreenHintKind({ ua: ANDROID, maxTouchPoints: 5, standalone: false })).toBe('android')
  })
  it('never shows when running from the home screen', () => {
    expect(homeScreenHintKind({ ua: IPHONE, maxTouchPoints: 5, standalone: true })).toBeNull()
    expect(homeScreenHintKind({ ua: ANDROID, maxTouchPoints: 5, standalone: true })).toBeNull()
  })
  it('never shows on a computer, a real Mac included', () => {
    expect(homeScreenHintKind({ ua: WINDOWS, maxTouchPoints: 0, standalone: false })).toBeNull()
    expect(homeScreenHintKind({ ua: IPAD_AS_MAC, maxTouchPoints: 0, standalone: false })).toBeNull()
  })
  it('keeps the dismissal through a sign-out (not an auton: cache key)', () => {
    expect(cacheKeysToRemove([HOME_SCREEN_HINT_KEY], null, null)).toEqual([])
  })
})
