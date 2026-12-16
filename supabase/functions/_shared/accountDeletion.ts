// Deleting one account, shared by delete-account (the person, from Settings)
// and account-lifecycle (30 days on no team).
//
// Order matters (2026-10-13). Nothing irreversible happens before the one step
// that can fail:
//   1. READ what will need cleaning up afterwards (the avatar path).
//   2. Delete the auth user. This is a single database transaction: it cascades
//      through profiles -> team_members, reactions, etc., and if any part of it
//      fails the whole thing rolls back and the account is untouched.
//   3. Only after that succeeds: remove the avatar from Storage, then write the
//      audit record.
//
// Team content stays with the team as "Former member" (migrations 143, 145,
// 146); the avatar is the only personal file and the only one removed here.

// deno-lint-ignore no-explicit-any
type Admin = any

export async function deleteAccount(
  admin: Admin, userId: string, reason: 'self' | 'no_team_30_days' | 'unconfirmed_30_days',
): Promise<{ ok: true; avatarRemoved: boolean } | { ok: false; error: string }> {
  const { data: profile } = await admin
    .from('profiles')
    .select('avatar_url')
    .eq('id', userId)
    .maybeSingle()
  const avatarPath: string | null = profile?.avatar_url ?? null

  const { error: deleteErr } = await admin.auth.admin.deleteUser(userId)
  if (deleteErr) return { ok: false, error: deleteErr.message }

  let cleanupComplete = true
  if (avatarPath) {
    const { error: avErr } = await admin.storage.from('avatars').remove([avatarPath])
    if (avErr) cleanupComplete = false
  }

  // Non-identifying: the (now meaningless) user id, no email, no name.
  // audit_log.actor_id has no foreign key, so it can hold a deleted account's id.
  await admin.from('audit_log').insert({
    actor_id: reason === 'self' ? userId : null,
    action: 'account_deleted',
    subject_type: 'user',
    subject_id: userId,
    detail: { reason, avatar_removed: !!avatarPath && cleanupComplete, cleanup_complete: cleanupComplete },
  })
  return { ok: true, avatarRemoved: !!avatarPath && cleanupComplete }
}
