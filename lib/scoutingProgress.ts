// The live status lines on the Competition hub's cards (owner, 2026-12-10;
// replaces the numbered "How Scouting Works" steps of 2026-12-08). Counts only,
// read through the normal RLS-protected queries (lib/useScoutingProgress.ts).
// No order, no "next step": each card just says where its tool stands.

export type ScoutingProgress = {
  /** Highest published match form version for the season, or null (the sample form). */
  formVersion: number | null
  /** An unpublished draft exists. */
  formDraft: boolean
  /** Active scouting assignments at the event, and how many are the viewer's. */
  assignments: number
  myAssignments: number
  /** Scouting entries at the event, how many teams and how many scouts they cover. */
  entries: number
  teamsScouted: number
  scouts: number
  /** Teams on the event's Pick Board. */
  boardTeams: number
  /** Robots pit-scouted at the event. */
  pitRobots: number
}

export type HubCardKey = 'scout' | 'matchday' | 'pick' | 'data' | 'pitscout' | 'pitdata' | 'lookup' | 'leaderboard' | 'form' | 'assign'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The event's timing in words, from its TBA dates (YYYY-MM-DD, local days). */
export function eventTiming(ev: { start_date: string; end_date: string } | null, now = new Date()): string {
  if (!ev) return 'No event selected'
  const day = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1).getTime() }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const start = day(ev.start_date), end = day(ev.end_date)
  const DAY = 86_400_000
  if (today < start) {
    const n = Math.round((start - today) / DAY)
    return n === 1 ? 'Starts tomorrow' : `Starts in ${n} days`
  }
  if (today > end) return 'Event ended'
  const total = Math.round((end - start) / DAY) + 1
  return total === 1 ? 'Event today' : `Event day ${Math.round((today - start) / DAY) + 1} of ${total}`
}

/** One short status line per card (Krypton caps, one line, at most two facts), or null. */
export function hubStatus(key: HubCardKey, p: ScoutingProgress, opts: { waitingOnPhone?: number; event?: { start_date: string; end_date: string } | null; now?: Date } = {}): string | null {
  const waiting = opts.waitingOnPhone ?? 0
  switch (key) {
    case 'scout': {
      // At most two facts, and never "no entries" beside entries on the phone:
      // what is waiting here is named as such.
      const first = p.myAssignments > 0 ? `${p.myAssignments} to scout` : null
      const second = waiting > 0 ? `${waiting} to upload` : p.entries > 0 ? plural(p.entries, 'entry', 'entries') : 'No entries yet'
      return first ? `${first} · ${second}` : second
    }
    case 'matchday':
      return eventTiming(opts.event ?? null, opts.now)
    case 'pick':
      return p.boardTeams > 0 ? `${plural(p.boardTeams, 'team', 'teams')} ranked` : 'Not started'
    case 'data':
      return p.teamsScouted > 0 ? `${plural(p.teamsScouted, 'team', 'teams')} scouted` : 'No entries yet'
    case 'pitscout':
      return p.pitRobots > 0 ? `${plural(p.pitRobots, 'robot', 'robots')} done` : 'No robots yet'
    case 'pitdata':
      return p.pitRobots > 0 ? `${plural(p.pitRobots, 'robot', 'robots')} on file` : 'No robots yet'
    case 'lookup':
      return 'Any team, any year'
    case 'leaderboard':
      return p.scouts > 0 ? `${plural(p.scouts, 'scout', 'scouts')} so far` : 'No entries yet'
    case 'form':
      if (p.formVersion !== null) return `Version ${p.formVersion} in use${p.formDraft ? ' · draft open' : ''}`
      return p.formDraft ? 'Draft not published · sample form in use' : 'Sample form in use'
    case 'assign':
      return p.assignments > 0 ? plural(p.assignments, 'assignment', 'assignments') : 'No assignments yet'
    default:
      return null
  }
}
