import { dbAll, dbDelete } from './deviceDb'

// The storage-only part of the offline scouting queue (lib/offline/queue.ts),
// with no Supabase import, so lib/cacheHygiene.ts can clear other accounts'
// waiting entries without loading the client.

export type QueuedEntryBase = { client_id: string; user_id: string }

const listeners = new Set<() => void>()
export function onQueueChange(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l) } }
export function queueChanged(): void { for (const l of listeners) l() }

/** Every waiting entry except this account's (another account signed in). */
export async function clearQueueExcept(userId: string): Promise<void> {
  const all = await dbAll<QueuedEntryBase>('queue')
  const drop = all.filter((e) => e.user_id !== userId).map((e) => e.client_id)
  if (!drop.length) return
  await dbDelete('queue', drop)
  queueChanged()
}
