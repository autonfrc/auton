import { readStoredSessionRaw } from './authStorage'

/** The user id in this device's stored session (expired or not), or null when there is none. */
export function storedUserId(): string | null {
  try {
    const id = JSON.parse(readStoredSessionRaw() ?? 'null')?.user?.id
    return typeof id === 'string' && id ? id : null
  } catch { return null }
}

/** Which session a token belongs to: the JWT's session_id, the same across refreshes. */
export function sessionKey(s: { access_token?: string; refresh_token?: string; user?: { id?: string } }): string {
  try {
    const part = (s.access_token ?? '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const id = JSON.parse(atob(part)).session_id
    if (typeof id === 'string') return id
  } catch { /* not a JWT */ }
  return `${s.user?.id}:${s.refresh_token}`
}
