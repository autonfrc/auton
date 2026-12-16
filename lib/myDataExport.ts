// "Download my data" (Settings). The ACCOUNT belongs to the person, everything
// made inside a team belongs to the team (docs/data-ownership.md), so this is
// the account only: the login email, the profile, the notification settings,
// and the teams the account has been on (team number, role, joined, left; from
// membership_history, migration 159), and whether an attendance PIN is set
// (migration 160; only its bcrypt hash is stored, so the PIN itself cannot be
// exported). No team content: messages, posts, hours
// and the rest stay with the team, which exports them itself (Settings > Team
// Data, team admin).
import { supabase } from './supabase'

export type MyDataExport = {
  exported_at: string
  account: { email: string | null; pending_new_email: string | null; created_at: string | null }
  profile: Record<string, unknown> | null
  notification_settings: Record<string, unknown>
  teams: { team_number: number; team_name: string | null; role: string; joined_at: string; left_at: string | null }[]
  attendance_pin_set: boolean
  note: string
}

// Explicit columns: the person's own account fields. primary_sub_team_id is a
// team's sub-team, so it is left out.
const PROFILE_COLUMNS =
  'id, display_name, first_name, last_name, username, avatar_url, timezone_override, age_verified_at, created_at, trusted, is_admin, invite_redemptions_count'

export async function buildMyDataExport(): Promise<MyDataExport> {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not signed in.')
  const [profileRes, prefsRes, historyRes, pinRes] = await Promise.all([
    supabase.from('profiles').select(PROFILE_COLUMNS).eq('id', user.id).single(),
    supabase.from('notification_prefs').select('prefs').eq('user_id', user.id).maybeSingle(),
    supabase.from('membership_history').select('team_number, role, joined_at, left_at')
      .eq('user_id', user.id).order('joined_at'),
    supabase.rpc('attendance_pin_status'),
  ])
  if (profileRes.error) throw new Error(profileRes.error.message)
  if (historyRes.error) throw new Error(historyRes.error.message)
  const history = (historyRes.data ?? []) as { team_number: number; role: string; joined_at: string; left_at: string | null }[]
  const numbers = [...new Set(history.map((h) => h.team_number))]
  const names: Record<number, string | null> = {}
  if (numbers.length) {
    const { data: teams } = await supabase.from('teams').select('team_number, name').in('team_number', numbers)
    for (const t of (teams ?? []) as { team_number: number; name: string | null }[]) names[t.team_number] = t.name
  }
  return {
    exported_at: new Date().toISOString(),
    account: {
      email: user.email ?? null,
      pending_new_email: (user as { new_email?: string }).new_email ?? null,
      created_at: user.created_at ?? null,
    },
    profile: (profileRes.data ?? null) as Record<string, unknown> | null,
    notification_settings: ((prefsRes.data?.prefs ?? {}) as Record<string, unknown>),
    teams: history.map((h) => ({ ...h, team_name: names[h.team_number] ?? null })),
    attendance_pin_set: !!(pinRes.data as { set?: boolean } | null)?.set,
    note: 'Your account data. Team content (messages, posts, files, hours, scouting) belongs to your team and is not included; your team admin can export it.',
  }
}
