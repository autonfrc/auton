// Profile photo upload messages (owner, 2026-12-03: a failed upload always says
// why in plain words, never fails silently and never shows raw storage text).

export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp']

export const AVATAR_MSG = {
  type: 'That file can’t be used as a photo. Choose a JPEG, PNG or WebP image.',
  tooBigPick: 'That photo is over 25 MB. Choose a smaller one.',
  tooBigSaved: 'That photo is still too large to save after cropping. Try a different photo.',
  unreadable: 'That file couldn’t be opened as a photo. Choose a JPEG, PNG or WebP image.',
  prepare: 'Your browser couldn’t prepare the cropped photo. Try again, or try a different photo.',
  network: 'Couldn’t reach AUTON. Check your connection and try again.',
  signedOut: 'You’ve been signed out. Sign in again, then try once more.',
  profile: 'The photo uploaded but couldn’t be added to your profile. Try again.',
  generic: 'The photo couldn’t be saved. Try again.',
} as const

/** A picked file the uploader can take, or the message saying why not. */
export function checkPickedPhoto(file: { type: string; size: number }, maxBytes: number): string | null {
  if (!AVATAR_TYPES.includes(file.type)) return AVATAR_MSG.type
  if (file.size > maxBytes) return AVATAR_MSG.tooBigPick
  return null
}

/** Any upload failure (storage, profile update, network) as a plain message. */
export function avatarUploadMessage(err: unknown, stage: 'upload' | 'profile' = 'upload'): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : (err as { message?: string } | null)?.message ?? ''
  const m = raw.toLowerCase()
  if (/failed to fetch|networkerror|network request failed|load failed|timed? ?out|err_internet|offline/.test(m)) return AVATAR_MSG.network
  if (/exceeded the maximum|too large|payload too large|entity too large|413|file size/.test(m)) return AVATAR_MSG.tooBigSaved
  if (/mime|content type|invalid_mime_type|not supported|unsupported/.test(m)) return AVATAR_MSG.type
  if (/not signed in|jwt|session|unauthori[sz]ed|401/.test(m)) return AVATAR_MSG.signedOut
  return stage === 'profile' ? AVATAR_MSG.profile : AVATAR_MSG.generic
}
