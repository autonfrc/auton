// Tier-2 data cache (auton:dc:<user>:<scope>:<type>). Kept in lib/kv: localStorage
// on the web (the same keys AsyncStorage used there), MMKV on native. The async
// signatures stay so callers need no change; every read is synchronous underneath.
import { kv } from './kv'
import { storedUserId } from './offline/owner'

const PREFIX = 'auton:dc'

function cacheKey(userId: string, scopeId: string | number, dataType: string): string {
  return `${PREFIX}:${userId}:${scopeId}:${dataType}`
}

export async function readDC<T>(userId: string, scopeId: string | number, dataType: string): Promise<T | null> {
  return readDCSync<T>(userId, scopeId, dataType)
}

// The same entry, read synchronously. For a screen that must show its cached
// data in the pass that hydrates it, before the browser paints.
export function readDCSync<T>(userId: string, scopeId: string | number, dataType: string): T | null {
  try {
    const raw = kv.get(cacheKey(userId, scopeId, dataType))
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

export async function writeDC<T>(userId: string, scopeId: string | number, dataType: string, data: T): Promise<void> {
  // An answer that arrives after a sign-out must not be kept for that person.
  if (storedUserId() !== userId) return
  try { kv.set(cacheKey(userId, scopeId, dataType), JSON.stringify(data)) } catch { /* non-fatal */ }
}

export async function clearUserDC(userId: string): Promise<void> {
  for (const k of kv.keys()) if (k.startsWith(`${PREFIX}:${userId}:`)) kv.remove(k)
}

export async function clearScopeDC(userId: string, scopeId: string | number): Promise<void> {
  for (const k of kv.keys()) if (k.startsWith(`${PREFIX}:${userId}:${scopeId}:`)) kv.remove(k)
}
