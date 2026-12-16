// Full team wipe (CTO feedback Phase 4). The database part is one
// transaction in wipe_team_data() (migration 151): every row the team owns,
// the team row reset to unclaimed, members' accounts scheduled for deletion,
// one non-identifying audit row, and the team's Storage objects queued in
// pending_storage_deletions. This removes those files through the Storage API
// (SQL cannot), and anything that fails stays queued for the daily
// account-lifecycle run to retry.

// deno-lint-ignore no-explicit-any
type Admin = any

export type WipeTrigger = 'in_app' | 'contract_end' | 'support' | 'orphaned'

export async function wipeTeam(admin: Admin, team: number, actor: string | null, trigger: WipeTrigger) {
  const { data, error } = await admin.rpc('wipe_team_data', { p_team: team, p_actor: actor, p_trigger: trigger })
  if (error) throw new Error(`wipe_team_data failed: ${error.message}`)
  const storage = await drainStorageDeletions(admin, team)
  return { result: data as { rows: number; members: number; storage_objects: number }, storage }
}

/** Remove queued Storage objects (one team's, or everyone's when team is null). */
export async function drainStorageDeletions(admin: Admin, team: number | null, limit = 1000) {
  let q = admin.from('pending_storage_deletions').select('bucket_id, object_name, attempts').limit(limit)
  if (team !== null) q = q.eq('for_team', team)
  const { data: queued, error } = await q
  if (error) throw new Error(`pending_storage_deletions read failed: ${error.message}`)
  const byBucket = new Map<string, { object_name: string; attempts: number }[]>()
  for (const r of queued ?? []) {
    if (!byBucket.has(r.bucket_id)) byBucket.set(r.bucket_id, [])
    byBucket.get(r.bucket_id)!.push(r)
  }
  let removed = 0
  let failed = 0
  for (const [bucket, items] of byBucket) {
    for (let i = 0; i < items.length; i += 100) {
      const batch = items.slice(i, i + 100)
      const names = batch.map((b) => b.object_name)
      // Removing a path that is already gone is not an error, so a retry is safe.
      const { error: rmErr } = await admin.storage.from(bucket).remove(names)
      if (rmErr) {
        failed += batch.length
        for (const b of batch) {
          await admin.from('pending_storage_deletions')
            .update({ attempts: b.attempts + 1, last_error: rmErr.message.slice(0, 200) })
            .eq('bucket_id', bucket).eq('object_name', b.object_name)
        }
        continue
      }
      await admin.from('pending_storage_deletions').delete().eq('bucket_id', bucket).in('object_name', names)
      removed += batch.length
    }
  }
  return { removed, failed }
}
