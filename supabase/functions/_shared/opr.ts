// Our own OPR from The Blue Alliance's match results (owner, 2026-12-08): the
// fallback rating when Statbotics has no data for a team. Pure: no network.
//
// OPR is the least-squares answer to "alliance score = sum of its three
// teams' contributions" over an event's QUALIFICATION matches (as TBA computes
// it). Component OPRs (auto, teleop, endgame) solve the same system with a
// score-breakdown field in place of the score; which fields make up each
// component differs every game, so they come from the season config
// (`opr_components`), never from this file. Checked against TBA's own
// /event/{key}/oprs and /coprs by scripts/opr-check.ts.

export type TbaAlliance = { score?: number | null; team_keys?: string[] | null }
export type TbaMatch = {
  comp_level?: string
  winning_alliance?: string | null
  alliances?: { red?: TbaAlliance; blue?: TbaAlliance }
  score_breakdown?: { red?: Record<string, unknown> | null; blue?: Record<string, unknown> | null } | null
}

// Each component is a list of score-breakdown fields added together; a field
// written "-name" is subtracted (a game whose teleop total includes endgame).
export type OprComponents = { auto?: string[]; teleop?: string[]; endgame?: string[] }
export const COMPONENT_KEYS = ['auto', 'teleop', 'endgame'] as const
export type ComponentKey = typeof COMPONENT_KEYS[number]

export type TeamOpr = {
  opr: number
  components: Partial<Record<ComponentKey, number>> | null
  matches: number                                  // qualification matches played
  record: { wins: number; losses: number; ties: number }   // every played match at the event
}
export type EventOpr = { quals: number; teams: Record<string, TeamOpr>; components: boolean }

// A team needs at least this many qualification matches for an OPR worth showing.
export const MIN_MATCHES = 3

// A team's number from its TBA key. A second robot of a team ("frc4788B",
// Australian and some offseason events) is its own unknown in the system but
// has no team number of ours, so it gets no result.
const teamNum = (k: string): number | null => {
  const m = /^frc(\d{1,6})$/.exec(k)
  return m ? Number(m[1]) : null
}

// The value of one component for one alliance, or null when a field is missing.
export function componentValue(breakdown: Record<string, unknown> | null | undefined, fields: string[]): number | null {
  if (!breakdown || fields.length === 0) return null
  let sum = 0
  for (const raw of fields) {
    const neg = raw.startsWith('-')
    const v = breakdown[neg ? raw.slice(1) : raw]
    if (typeof v !== 'number' || !Number.isFinite(v)) return null
    sum += neg ? -v : v
  }
  return sum
}

// Solves (A^T A) x = A^T b for every right-hand side at once. Gaussian
// elimination with partial pivoting on the normal equations plus a tiny ridge,
// which only matters when the system is singular (a team that never played).
function solveNormal(ata: number[][], atb: number[][]): number[][] {
  const n = ata.length
  const k = atb[0]?.length ?? 0
  const a = ata.map((row, i) => row.map((v, j) => v + (i === j ? 1e-9 : 0)))
  const b = atb.map((row) => row.slice())
  for (let col = 0; col < n; col++) {
    let p = col
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[p][col])) p = r
    if (p !== col) { [a[p], a[col]] = [a[col], a[p]]; [b[p], b[col]] = [b[col], b[p]] }
    const d = a[col][col]
    if (Math.abs(d) < 1e-12) continue
    for (let r = col + 1; r < n; r++) {
      const f = a[r][col] / d
      if (f === 0) continue
      for (let c = col; c < n; c++) a[r][c] -= f * a[col][c]
      for (let c = 0; c < k; c++) b[r][c] -= f * b[col][c]
    }
  }
  const x = Array.from({ length: n }, () => new Array(k).fill(0))
  for (let r = n - 1; r >= 0; r--) {
    const d = a[r][r]
    for (let c = 0; c < k; c++) {
      let s = b[r][c]
      for (let j = r + 1; j < n; j++) s -= a[r][j] * x[j][c]
      x[r][c] = Math.abs(d) < 1e-12 ? 0 : s / d
    }
  }
  return x
}

const round = (v: number) => Math.round(v * 100) / 100

// OPR (and component OPRs when the config names fields that every played
// qualification match has) for every team at an event.
export function eventOpr(matches: TbaMatch[], components?: OprComponents | null): EventOpr {
  const played = matches.filter((m) =>
    typeof m.alliances?.red?.score === 'number' && (m.alliances.red.score as number) >= 0 &&
    typeof m.alliances?.blue?.score === 'number' && (m.alliances.blue.score as number) >= 0)
  const quals = played.filter((m) => m.comp_level === 'qm')

  // Which components every qualification match can supply.
  const comps = COMPONENT_KEYS.filter((c) => {
    const fields = components?.[c]
    if (!fields || fields.length === 0 || quals.length === 0) return false
    return quals.every((m) => componentValue(m.score_breakdown?.red, fields) !== null &&
      componentValue(m.score_breakdown?.blue, fields) !== null)
  })

  const index = new Map<string, number>()
  const rows: { teams: number[]; values: number[] }[] = []
  for (const m of quals) {
    for (const side of ['red', 'blue'] as const) {
      const al = m.alliances![side]!
      const teams = (al.team_keys ?? []).filter((k) => typeof k === 'string' && /^frc\d{1,6}[A-Z]?$/.test(k))
      if (teams.length === 0) continue
      for (const t of teams) if (!index.has(t)) index.set(t, index.size)
      const values = [al.score as number, ...comps.map((c) => componentValue(m.score_breakdown?.[side], components![c]!)!)]
      rows.push({ teams: teams.map((t) => index.get(t)!), values })
    }
  }

  const n = index.size
  const k = 1 + comps.length
  const ata = Array.from({ length: n }, () => new Array(n).fill(0))
  const atb = Array.from({ length: n }, () => new Array(k).fill(0))
  const qualCount = new Array(n).fill(0)
  for (const r of rows) {
    for (const i of r.teams) {
      qualCount[i]++
      for (const j of r.teams) ata[i][j] += 1
      for (let c = 0; c < k; c++) atb[i][c] += r.values[c]
    }
  }
  const x = n > 0 ? solveNormal(ata, atb) : []

  const teams: Record<string, TeamOpr> = {}
  for (const [k, i] of index) {
    const t = teamNum(k)
    if (t === null || qualCount[i] < MIN_MATCHES) continue
    teams[String(t)] = {
      opr: round(x[i][0]),
      components: comps.length ? Object.fromEntries(comps.map((c, ci) => [c, round(x[i][ci + 1])])) : null,
      matches: qualCount[i],
      record: { wins: 0, losses: 0, ties: 0 },
    }
  }
  // Win-loss-tie over every played match at the event (quals and playoffs).
  for (const m of played) {
    for (const side of ['red', 'blue'] as const) {
      for (const key of m.alliances![side]!.team_keys ?? []) {
        const t = teamNum(key)
        const rec = t === null ? null : teams[String(t)]?.record
        if (!rec) continue
        const w = m.winning_alliance ?? ''
        if (w === side) rec.wins++
        else if (w === '') rec.ties++
        else rec.losses++
      }
    }
  }
  return { quals: quals.length, teams, components: comps.length > 0 }
}
