// Where the scout's signing key is kept on the web: the offline store (IndexedDB), this
// account only, cleared with the rest of the offline data. Phones: signingKeyStore.ts.
import { keep, offlineKey, recall } from './store'

const keyName = (userId: string) => offlineKey(userId, null, 'signing_key')

/** true when it was stored. keep() checks that it is the person signed in here. */
export async function keepSigningKey(userId: string, key: string): Promise<boolean> {
  await keep(keyName(userId), key)
  return (await readSigningKey(userId)) === key
}

export async function readSigningKey(userId: string): Promise<string | null> {
  return (await recall<string>(keyName(userId)))?.v ?? null
}
