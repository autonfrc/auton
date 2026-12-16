import { supabase } from '../supabase'
import { deviceUserId } from './session'
import { keepSigningKey, readSigningKey } from './signingKeyStore'
import { hmacHex, signedMessage } from './hmac'
import { canSign } from './hmacSha256'
export { hmacHex, signedMessage } from './hmac'

// Signed scouting entries (owner, 2026-11-25; migration 185, after the phase 2
// security review). While online, a scout's phone fetches its own signing key
// (get_scout_signing_key: one random key per account, readable only by that
// account) and keeps it on the device. Every entry saved offline is signed with
// it (HMAC-SHA-256), so when a lead uploads entries scanned by QR, the server
// can check that the named scout's own phone made them; a code built anywhere
// else is refused. The key is kept for this account only and cleared on sign-out and
// when another account signs in; on phones in the encrypted session store
// (lib/offline/signingKeyStore.ts), on the web with the offline data.

/** Fetches (or creates) this account's key while online and keeps it; true when it did. */
export async function refreshSigningKey(userId: string | null): Promise<boolean> {
  if (!userId) return false
  const s = (await supabase.auth.getSession()).data.session
  if (!s || s.user.id !== userId) return false
  const { data, error } = await supabase.rpc('get_scout_signing_key')
  if (error || typeof data !== 'string' || !/^[0-9a-f]{64}$/.test(data)) return false
  // The answer can arrive after a sign-out, or be for whoever signed in since: never kept then.
  if ((await deviceUserId()) !== userId) return false
  return keepSigningKey(userId, data)
}

/** Whether this device holds the account's key (offline preparation, lib/offline/prepare.ts). */
export async function hasSigningKey(userId: string): Promise<boolean> {
  return !!(await readSigningKey(userId))
}

/** The signature for an entry, or null when this phone has no key yet (it was never online since). */
export async function signEntry(userId: string, e: Parameters<typeof signedMessage>[0], d: string): Promise<string | null> {
  try {
    if (!canSign()) return null
    const k = await readSigningKey(userId)
    return k ? await hmacHex(k, signedMessage(e, d)) : null
  } catch { return null }
}
