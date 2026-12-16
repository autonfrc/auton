// What a screen shows for a team's rating, from statbotics-team's answer
// (owner, 2026-12-08). Every value carries its source: EPA (Statbotics) or
// OPR (computed by us from The Blue Alliance's match results, never called
// EPA). A stored Statbotics value shown because Statbotics failed says "as of"
// its date.

import { topPercent } from './topPercent'

export type StatboticsStats = {
  year?: number
  epa?: {
    total_points?: number
    ranks?: { total?: { rank?: number; percentile?: number } }
  }
  record?: { wins?: number; losses?: number; ties?: number; winrate?: number }
}

export type OprInfo = {
  event_key: string
  event_name: string | null
  opr: number
  components: { auto?: number; teleop?: number; endgame?: number } | null
  matches: number
  record: { wins: number; losses: number; ties: number }
  as_of: string
}

export type StatsResponse = {
  stats?: StatboticsStats | null
  source?: string | null
  as_of?: string | null
  stale?: boolean
  down?: boolean
  opr?: OprInfo | null
}

export type Rating = {
  kind: 'EPA' | 'OPR' | null
  value: string | null          // "38.2"
  worldRank: string | null      // "Top 12%" (EPA only)
  winRate: string | null        // "71%"
  components: { label: 'AUTO' | 'TELEOP' | 'ENDGAME'; value: string }[]
  /** Win-loss-tie ("8-4-0"): TBA match results (OPR) or Statbotics' record. */
  record: string | null
  /** A few words under the value in a table cell ("AS OF DEC 6", "12 MATCHES"), or null. */
  short: string | null
  note: string | null           // the source line under the numbers, when one is needed
  empty: string | null          // the sentence shown when there is nothing at all
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "Dec 6, 3:40 PM" in the device's time zone, with the year when it differs.
export function asOfText(iso: string, now = new Date()): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const h = d.getHours()
  const time = `${h % 12 === 0 ? 12 : h % 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
  const year = d.getFullYear() !== now.getFullYear() ? `, ${d.getFullYear()}` : ''
  return `${MONTHS[d.getMonth()]} ${d.getDate()}${year}, ${time}`
}

const pct = (wins: number, losses: number, ties: number): string | null => {
  const n = wins + losses + ties
  return n > 0 ? `${Math.round((wins / n) * 100)}%` : null
}

export function ratingOf(resp: StatsResponse | null | undefined, now = new Date()): Rating {
  const none: Rating = { kind: null, value: null, worldRank: null, winRate: null, components: [], record: null, short: null, note: null, empty: null }
  const source = resp?.source ?? null
  const downNote = "Statbotics isn't responding."

  if (source === 'opr' && resp?.opr) {
    const o = resp.opr
    const comps: Rating['components'] = []
    if (o.components?.auto != null) comps.push({ label: 'AUTO', value: o.components.auto.toFixed(1) })
    if (o.components?.teleop != null) comps.push({ label: 'TELEOP', value: o.components.teleop.toFixed(1) })
    if (o.components?.endgame != null) comps.push({ label: 'ENDGAME', value: o.components.endgame.toFixed(1) })
    const where = o.event_name ? `${o.event_name} (${o.event_key})` : o.event_key
    return {
      ...none,
      kind: 'OPR',
      value: o.opr.toFixed(1),
      winRate: pct(o.record.wins, o.record.losses, o.record.ties),
      record: `${o.record.wins}-${o.record.losses}-${o.record.ties}`,
      short: `${o.matches} ${o.matches === 1 ? 'MATCH' : 'MATCHES'}`,
      components: comps,
      note: `OPR from TBA match results at ${where}, ${o.matches} matches. Not EPA. ${resp.down ? downNote : 'Statbotics has no data.'}`,
    }
  }

  const s = resp?.stats ?? null
  if (!s) {
    if (source === 'unavailable') return { ...none, empty: "No stats yet: Statbotics isn't responding and this team has no match results this season." }
    if (source === null) return none
    return { ...none, empty: 'No Statbotics data or match results for this team yet.' }
  }

  const epa = s.epa?.total_points
  const percentile = s.epa?.ranks?.total?.percentile
  const winrate = s.record?.winrate
  const rating: Rating = {
    ...none,
    kind: epa !== undefined ? 'EPA' : null,
    value: epa !== undefined ? epa.toFixed(1) : null,
    worldRank: percentile !== undefined ? topPercent(percentile) : null,
    winRate: winrate !== undefined ? `${(winrate * 100).toFixed(0)}%` : null,
    record: typeof s.record?.wins === 'number' && typeof s.record?.losses === 'number'
      ? `${s.record.wins}-${s.record.losses}-${s.record.ties ?? 0}` : null,
  }
  const asOf = resp?.as_of ? asOfText(resp.as_of, now) : ''
  const notes: string[] = []
  if (source === 'year_fallback') notes.push('Season-long EPA: no event-specific data yet.')
  if (source === 'career_fallback') {
    notes.push(s.year ? `${s.year} EPA: the last season with data.` : 'Last season with data.')
  }
  if (resp?.stale && asOf) notes.push(`Statbotics, as of ${asOf}. ${downNote}`)
  rating.note = notes.length ? notes.join(' ') : null
  if (resp?.stale && resp.as_of) {
    const d = new Date(resp.as_of)
    if (!Number.isNaN(d.getTime())) rating.short = `AS OF ${MONTHS[d.getMonth()].toUpperCase()} ${d.getDate()}`
  } else if (source === 'year_fallback') rating.short = 'SEASON'
  else if (source === 'career_fallback' && s.year) rating.short = String(s.year)
  return rating
}
