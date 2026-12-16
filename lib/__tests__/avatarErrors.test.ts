import { AVATAR_MSG, avatarUploadMessage, checkPickedPhoto } from '../avatarErrors'

const MB = 1024 * 1024
describe('checkPickedPhoto', () => {
  it('takes JPEG, PNG and WebP up to the limit', () => {
    expect(checkPickedPhoto({ type: 'image/jpeg', size: 12 * MB }, 25 * MB)).toBeNull()
    expect(checkPickedPhoto({ type: 'image/webp', size: 1 }, 25 * MB)).toBeNull()
  })
  it('says why it refuses one', () => {
    expect(checkPickedPhoto({ type: 'image/heic', size: MB }, 25 * MB)).toBe(AVATAR_MSG.type)
    expect(checkPickedPhoto({ type: 'application/pdf', size: MB }, 25 * MB)).toBe(AVATAR_MSG.type)
    expect(checkPickedPhoto({ type: 'image/png', size: 26 * MB }, 25 * MB)).toBe(AVATAR_MSG.tooBigPick)
  })
})

describe('avatarUploadMessage', () => {
  it('names a network failure', () => {
    expect(avatarUploadMessage(new TypeError('Failed to fetch'))).toBe(AVATAR_MSG.network)
    expect(avatarUploadMessage(new Error('Load failed'))).toBe(AVATAR_MSG.network)
  })
  it('names a file still too large after cropping', () => {
    expect(avatarUploadMessage(new Error('The object exceeded the maximum allowed size'))).toBe(AVATAR_MSG.tooBigSaved)
  })
  it('names a wrong type', () => {
    expect(avatarUploadMessage({ message: 'mime type image/gif is not supported' })).toBe(AVATAR_MSG.type)
  })
  it('names a lost session', () => {
    expect(avatarUploadMessage(new Error('Not signed in.'))).toBe(AVATAR_MSG.signedOut)
  })
  it('never passes raw server text through', () => {
    expect(avatarUploadMessage(new Error('new row violates row-level security policy'))).toBe(AVATAR_MSG.generic)
    expect(avatarUploadMessage(new Error('permission denied for column x'), 'profile')).toBe(AVATAR_MSG.profile)
    expect(avatarUploadMessage(null)).toBe(AVATAR_MSG.generic)
  })
})
