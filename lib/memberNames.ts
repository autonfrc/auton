// Names for team content whose author has LEFT the team (migration 159).
//
// profiles' RLS lets a member read the profiles of current teammates only, so
// an embed like `profiles!author_id(display_name)` comes back null once the
// author has left. member_display_names(ids) returns just id, display_name and
// avatar_url, for the people the caller shares a team with now or shared one
// with before (never the rest of the profile row). A null author id means the
// account was deleted: show FORMER_MEMBER (lib/formerMember.ts).
import { supabase } from './supabase'

export type MemberName = { display_name: string | null; avatar_url: string | null }

// id -> name for every id the caller may name. Unknown ids are left out.
export async function fetchMemberNames(ids: (string | null | undefined)[]): Promise<Record<string, MemberName>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))]
  const out: Record<string, MemberName> = {}
  for (let i = 0; i < unique.length; i += 500) {
    const { data } = await supabase.rpc('member_display_names', { p_ids: unique.slice(i, i + 500) })
    for (const r of (data ?? []) as { id: string; display_name: string | null; avatar_url: string | null }[]) {
      out[r.id] = { display_name: r.display_name, avatar_url: r.avatar_url }
    }
  }
  return out
}

// For rows that embed an author profile: fills the embed where it came back
// null but the author id is set (they left the team). Other fields of the
// embed (first_name, last_name) stay null: only the display name and avatar
// are shared for a former member.
export async function fillFormerAuthors<T>(rows: T[], idKey: keyof T, embedKey: keyof T): Promise<T[]> {
  const missing = rows
    .filter((r) => !!r[idKey] && !r[embedKey])
    .map((r) => r[idKey] as unknown as string)
  if (missing.length === 0) return rows
  const names = await fetchMemberNames(missing)
  return rows.map((r) => {
    const id = r[idKey] as unknown as string | null
    if (!id || r[embedKey] || !names[id]) return r
    return { ...r, [embedKey]: { display_name: names[id].display_name, avatar_url: names[id].avatar_url, first_name: null, last_name: null } }
  })
}
