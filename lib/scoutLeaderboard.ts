// Scouting Leaderboard (owner, 2026-11-19): who scouted what, against what they
// were assigned, so the page doubles as the accountability view. Pure: the
// screen loads the rows (RLS-protected queries) and this builds the table.

export type LbMember = { user_id: string; display_name: string }
export type LbEntry = { id: string; scout_id: string | null; event_key: string; match_key: string; target_team: number; created_at: string }
export type LbAssignment = { scout_id: string | null; event_key: string; match_key: string; target_team: number }
export type LbPit = { created_by: string | null; event_key: string | null; target_team_number: number; created_at: string }

export type LbItem =
  | { kind: 'entry'; id: string; label: string; at: string; sortKey: string }
  | { kind: 'missed'; label: string; sortKey: string }

export type LbRow = {
  user_id: string
  name: string
  rank: number
  matches: number
  pit: number
  assigned: number
  done: number
  missed: number
  lastScouted: string | null
  items: LbItem[]
}

export type LbSummary = {
  matches: number
  expected: number
  completion: number | null
  pitTeams: number
  teamsSeen: number
  topScouts: { name: string; matches: number }[]
}

export const PRESEASON = 'preseason'

/** "Qual 34", "Practice 2", "Playoff 5", "Final 1" from a TBA-style match key. */
export function matchName(matchKey: string): string {
  const code = (matchKey.includes('_') ? matchKey.split('_').pop() : matchKey) ?? matchKey
  const n = code.match(/(\d+)$/)?.[1] ?? ''
  if (code.startsWith('qm')) return `Qual ${n}`
  if (code.startsWith('pm') || code.startsWith('pr')) return `Practice ${n}`
  if (code.startsWith('sf')) return `Playoff ${code.match(/^sf(\d+)/)?.[1] ?? n}`
  if (code.startsWith('f')) return `Final ${n}`
  if (code.startsWith('free')) return 'Free scouting'
  return `Match ${n || code}`
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** "Qual 34 · Team 12104 · Preseason · Nov 14" (date only for scouted entries). */
export function itemLabel(matchKey: string, team: number, eventName: string, at?: string): string {
  return [matchName(matchKey), `Team ${team}`, eventName, ...(at ? [shortDate(at)] : [])].join(' · ')
}

function sortNum(matchKey: string): string {
  const n = Number(matchKey.match(/(\d+)$/)?.[1] ?? 0)
  return String(n).padStart(5, '0')
}

const key = (scout: string | null, a: { match_key: string; target_team: number }) => `${scout}|${a.match_key}|${a.target_team}`

export function buildLeaderboard(
  members: LbMember[], entries: LbEntry[], assignments: LbAssignment[], pits: LbPit[],
  event: string | 'all', eventName: (key: string) => string,
): { rows: LbRow[]; summary: LbSummary } {
  const inEvent = <T extends { event_key: string | null }>(x: T) => event === 'all' || x.event_key === event
  const ents = entries.filter(inEvent)
  const asg = assignments.filter(inEvent)
  const pit = pits.filter(inEvent)
  const doneKeys = new Set(ents.map((e) => key(e.scout_id, e)))

  const rows: LbRow[] = members.map((m) => {
    const mine = ents.filter((e) => e.scout_id === m.user_id).sort((a, b) => b.created_at.localeCompare(a.created_at))
    const myAsg = asg.filter((a) => a.scout_id === m.user_id)
    const missedAsg = myAsg.filter((a) => !doneKeys.has(key(m.user_id, a)))
    const items: LbItem[] = [
      ...mine.map((e): LbItem => ({ kind: 'entry', id: e.id, at: e.created_at, sortKey: '1' + e.created_at, label: itemLabel(e.match_key, e.target_team, eventName(e.event_key), e.created_at) })),
      ...missedAsg
        .slice().sort((a, b) => sortNum(a.match_key).localeCompare(sortNum(b.match_key)))
        .map((a): LbItem => ({ kind: 'missed', sortKey: '0' + sortNum(a.match_key), label: itemLabel(a.match_key, a.target_team, eventName(a.event_key)) })),
    ]
    return {
      user_id: m.user_id, name: m.display_name, rank: 0,
      matches: mine.length,
      pit: pit.filter((p) => p.created_by === m.user_id).length,
      assigned: myAsg.length,
      done: myAsg.length - missedAsg.length,
      missed: missedAsg.length,
      lastScouted: mine[0]?.created_at ?? null,
      items,
    }
  })
  rows.sort((a, b) => b.matches - a.matches || b.done - a.done || a.name.localeCompare(b.name))
  rows.forEach((r, i) => { r.rank = i + 1 })

  const expected = asg.length
  const doneAll = asg.filter((a) => doneKeys.has(key(a.scout_id, a))).length
  const teamsSeen = new Set(ents.map((e) => e.target_team)).size
  const pitTeams = new Set(pit.map((p) => p.target_team_number)).size
  return {
    rows,
    summary: {
      matches: ents.length,
      expected,
      completion: expected ? Math.round((doneAll / expected) * 100) : null,
      pitTeams, teamsSeen,
      topScouts: rows.filter((r) => r.matches > 0).slice(0, 3).map((r) => ({ name: r.name, matches: r.matches })),
    },
  }
}
