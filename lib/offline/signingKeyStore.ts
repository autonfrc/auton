// Where the scout's signing key is kept on phones (owner, 2026-12-01): in the session's
// encrypted MMKV (lib/authStorage.ts, AES-256, key in Keychain / Keystore), not in the
// plain offline store. Web: lib/offline/signingKeyStore.web.ts (IndexedDB, as before).
import { keepSecret, readSecret } from '../authStorage'
import { dbDelete } from './deviceDb'
import { mayKeepFor } from './owner'

const NAME = 'signing_key'

/** true when it was stored. Only for the person signed in here. */
export async function keepSigningKey(userId: string, key: string): Promise<boolean> {
  if (!mayKeepFor(userId)) return false
  const ok = keepSecret(userId, NAME, key)
  // An earlier test build kept it in the plain offline store: that copy goes.
  await dbDelete('kv', [`${userId}:-:${NAME}`])
  return ok
}

export async function readSigningKey(userId: string): Promise<string | null> {
  return readSecret(userId, NAME)
}
