import { errorLabel, timingBucket } from '../captchaTelemetry'
import { scrubMessage } from '../errorReporting'

jest.mock('react-native', () => ({ Platform: { OS: 'web' } }))

describe('captcha telemetry', () => {
  it('buckets load times coarsely', () => {
    expect(timingBucket(400)).toBe('under 1s')
    expect(timingBucket(1500)).toBe('1-2s')
    expect(timingBucket(3000)).toBe('2-5s')
    expect(timingBucket(9999)).toBe('5-10s')
    expect(timingBucket(12000)).toBe('10-20s')
    expect(timingBucket(30000)).toBe('20-40s')
    expect(timingBucket(90000)).toBe('over 40s')
  })
  it('keeps only the digits of a Turnstile error code', () => {
    expect(errorLabel('110600')).toBe('error c110600')
    expect(errorLabel(300030)).toBe('error c300030')
    expect(errorLabel('<b>x</b>')).toBe('error unknown')
    expect(errorLabel(undefined)).toBe('error unknown')
  })
  it('survives the client scrubber unchanged (so the code stays readable)', () => {
    for (const m of ['error c110600', 'token in 10-20s', 'after retry, token in over 40s', 'no token after 10s']) {
      expect(scrubMessage(m)).toBe(m)
    }
  })
})
