// Match Day plan (owner, 2026-11-19; migration 176). Pure helpers shared by the
// Day Plan editor and My Schedule: event-time conversion, the lane layout that
// keeps overlapping blocks side by side, "+N" people lists, a person's day and
// conflicts. No React, no Supabase: everything here is unit-tested
// (lib/__tests__/dayPlan.test.ts).

export type PlanGroup = 'team' | 'drive' | 'pit' | 'scouting' | 'judging' | 'other'

export const PLAN_GROUPS: { key: PlanGroup; label: string; short: string; color: string }[] = [
  { key: 'team',     label: 'Whole team', short: 'Team',     color: '#9A9EA3' },
  { key: 'drive',    label: 'Drive team', short: 'Drive',    color: '#F59E0B' },
  { key: 'pit',      label: 'Pit crew',   short: 'Pit',      color: '#22C55E' },
  { key: 'scouting', label: 'Scouting',   short: 'Scouting', color: '#3B82F6' },
  { key: 'judging',  label: 'Judging',    short: 'Judging',  color: '#A855F7' },
  { key: 'other',    label: 'Other',      short: 'Other',    color: '#06B6D4' },
]
export const GROUP_BY_KEY: Record<PlanGroup, (typeof PLAN_GROUPS)[number]> =
  Object.fromEntries(PLAN_GROUPS.map((g) => [g.key, g])) as Record<PlanGroup, (typeof PLAN_GROUPS)[number]>

export type PlanBlock = {
  id: string
  team_number: number
  event_key: string
  day: string            // YYYY-MM-DD, the event's local date
  starts_at: string      // ISO
  ends_at: string        // ISO
  grp: PlanGroup
  title: string
  location: string | null
  note: string | null
  people: string[]       // user ids
}

// ── Event time ────────────────────────────────────────────────────────────────

/** Minutes since midnight of `iso` in time zone `tz`. */
export function minutesInZone(iso: string | number | Date, tz: string): number {
  const d = new Date(iso)
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0)
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0)
  return h * 60 + m
}

/** YYYY-MM-DD of `iso` in time zone `tz`. */
export function dateInZone(iso: string | number | Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
}

/** "9:05" / "13:20" (24-hour, as on the mock and in FRC schedules). */
export function clock(mins: number): string {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
}

/** The UTC instant of local time `hhmm` on `day` in `tz` (DST-safe to the minute). */
export function zonedToIso(day: string, mins: number, tz: string): string {
  const [y, mo, d] = day.split('-').map(Number)
  // Guess as if UTC, then correct by the zone's offset at that moment (twice,
  // so a DST change between the guess and the answer settles).
  let t = Date.UTC(y, mo - 1, d, Math.floor(mins / 60), mins % 60)
  for (let i = 0; i < 2; i++) {
    const shown = minutesInZone(t, tz) + dayDiff(dateInZone(t, tz), day) * 1440
    t += (mins - shown) * 60_000
  }
  return new Date(t).toISOString()
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86_400_000)
}

/** Parse "9:30", "0930", "930", "9" or "13:05" into minutes; null if not a time. */
export function parseClock(s: string): number | null {
  const t = s.trim().replace(/\s+/g, '')
  let m = /^(\d{1,2}):(\d{2})$/.exec(t)
  if (!m) m = /^(\d{1,2})(\d{2})$/.exec(t)
  if (!m) { const h = /^(\d{1,2})$/.exec(t); if (h) m = [t, h[1], '00'] as unknown as RegExpExecArray }
  if (!m) return null
  const h = Number(m[1]), mi = Number(m[2])
  if (h > 23 || mi > 59) return null
  return h * 60 + mi
}

/** Every date from start to end inclusive (YYYY-MM-DD). */
export function daysBetween(start: string, end: string): string[] {
  const out: string[] = []
  for (let t = Date.parse(start + 'T12:00:00Z'), e = Date.parse(end + 'T12:00:00Z'); t <= e && out.length < 14; t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10))
  }
  return out
}

/** "SAT 3/28" for a day chip. */
export function dayChip(day: string): string {
  const d = new Date(day + 'T12:00:00Z')
  const wd = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][d.getUTCDay()]
  return `${wd} ${d.getUTCMonth() + 1}/${d.getUTCDate()}`
}

// ── Lane layout ───────────────────────────────────────────────────────────────

export type LaneItem = { id: string; start: number; end: number }
export type Placed<T extends LaneItem> = T & { col: number; cols: number; span: number; top: number; height: number }

/**
 * Places a lane's items so nothing covers anything: an item is at least
 * `minHeight` px tall, and items whose drawn boxes overlap (using that drawn
 * height, not just their times) sit side by side in columns. Every item in
 * one overlapping cluster gets the same column count, so widths line up.
 */
export function layoutLane<T extends LaneItem>(items: T[], opts: { axisStart: number; pxPerMin: number; minHeight: number; gap?: number }): Placed<T>[] {
  const gap = opts.gap ?? 2
  const drawnEnd = (it: T) => Math.max(it.end, it.start + (opts.minHeight + gap) / opts.pxPerMin)
  const sorted = [...items].sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start) || a.id.localeCompare(b.id))
  const out: Placed<T>[] = []
  let cluster: { item: T; col: number }[] = []
  let colEnds: number[] = []
  let clusterEnd = -Infinity
  const flush = () => {
    const cols = Math.max(1, colEnds.length)
    for (const c of cluster) {
      const top = (c.item.start - opts.axisStart) * opts.pxPerMin
      const height = Math.max(opts.minHeight, (c.item.end - c.item.start) * opts.pxPerMin - gap)
      // Widen into the columns to the right that hold nothing overlapping this
      // item's drawn box (a lone short block beside a long one gets the room).
      let span = 1
      for (let k = c.col + 1; k < cols; k++) {
        const busy = cluster.some((o) => o.col === k && o.item.start < drawnEnd(c.item) && c.item.start < drawnEnd(o.item))
        if (busy) break
        span++
      }
      out.push({ ...c.item, col: c.col, cols, span, top, height })
    }
    cluster = []; colEnds = []; clusterEnd = -Infinity
  }
  for (const it of sorted) {
    if (it.start >= clusterEnd) flush()
    let col = colEnds.findIndex((e) => e <= it.start)
    if (col === -1) { col = colEnds.length; colEnds.push(0) }
    colEnds[col] = drawnEnd(it)
    cluster.push({ item: it, col })
    clusterEnd = Math.max(clusterEnd, drawnEnd(it))
  }
  flush()
  return out
}

/** The hours the grid shows (owner, 2026-12-03): from the hour of the first
 *  block to the hour after the last, no empty hours around them; 9:00-17:00
 *  for an empty day. */
export function axisRange(mins: { start: number; end: number }[]): { start: number; end: number } {
  if (mins.length === 0) return { start: 9 * 60, end: 17 * 60 }
  let s = Infinity, e = -Infinity
  for (const m of mins) { s = Math.min(s, m.start); e = Math.max(e, m.end) }
  const start = Math.floor(s / 60) * 60
  return { start, end: Math.max(start + 60, Math.min(24 * 60, Math.ceil(e / 60) * 60)) }
}

// ── Grid units (owner, 2026-12-03: blocks never sit side by side) ───────────

export type GroupRow<T extends LaneItem> = { item: T; y: number; long: boolean }
export type LaneUnit<T extends LaneItem> =
  | { kind: 'single'; item: T; top: number; height: number }
  | { kind: 'group'; rows: GroupRow<T>[]; top: number; height: number; start: number; end: number }

/**
 * A lane's items as full-width units. A lone item is drawn at its time, at
 * least `minHeight` tall. Items whose drawn boxes would overlap become one
 * group over their combined time: every item is one row (`rowHeight`) at its
 * own time, pushed down when the row above needs the room, and the group
 * grows to fit its rows (so it may reach past its last end time; anything
 * starting under it joins it). `long` marks an item of `longMin` minutes or
 * more, which the grid draws with a thin bar down to its end.
 */
export function layoutUnits<T extends LaneItem>(items: T[], opts: { axisStart: number; pxPerMin: number; minHeight: number; rowHeight: number; gap?: number; pad?: number; longMin?: number }): LaneUnit<T>[] {
  const gap = opts.gap ?? 4
  const pad = opts.pad ?? 8
  const longMin = opts.longMin ?? 30
  const px = opts.pxPerMin
  const sorted = [...items].sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start) || a.id.localeCompare(b.id))
  const units: LaneUnit<T>[] = []
  let cur: T[] = []
  let curBottom = -Infinity
  const shape = (list: T[]): LaneUnit<T> => {
    const first = list[0]
    const top = (first.start - opts.axisStart) * px
    if (list.length === 1) return { kind: 'single', item: first, top, height: Math.max(opts.minHeight, (first.end - first.start) * px - gap) }
    const g0 = first.start
    const g1 = Math.max(...list.map((i) => i.end))
    const rows: GroupRow<T>[] = []
    let y = 0
    for (const it of list) {
      const want = (it.start - g0) * px
      const at = Math.max(want, y)
      rows.push({ item: it, y: at, long: it.end - it.start >= longMin })
      y = at + opts.rowHeight
    }
    return { kind: 'group', rows, top, start: g0, end: g1, height: Math.max((g1 - g0) * px - gap, y + pad) }
  }
  for (const it of sorted) {
    const y = (it.start - opts.axisStart) * px
    if (cur.length && y < curBottom) {
      cur.push(it)
    } else {
      if (cur.length) units.push(shape(cur))
      cur = [it]
    }
    const u = shape(cur)
    curBottom = u.top + u.height + gap
  }
  if (cur.length) units.push(shape(cur))
  return units
}

// ── People ────────────────────────────────────────────────────────────────────

/** The first word of a display name ("Noah Kim" -> "Noah"); the whole name if one word. */
export function firstName(name: string): string {
  const t = name.trim()
  return t.split(/\s+/)[0] || t
}

/** "Noah, Hannah +4": at most `max` names, then a count. Never runs on. */
export function peopleSummary(names: string[], max = 2): string {
  if (names.length === 0) return ''
  const shown = names.slice(0, max).map(firstName).join(', ')
  return names.length > max ? `${shown} +${names.length - max}` : shown
}

// ── A person's day (My Schedule) ──────────────────────────────────────────────

export type MatchLite = {
  key: string
  label: string                 // "Q30"
  time: number | null           // unix seconds (predicted, else scheduled)
  red: string[]                 // team keys
  blue: string[]
}
export type AssignmentLite = { match_key: string; scout_id: string; target_team: number }

export type DayItem = {
  id: string
  kind: 'block' | 'scout' | 'match'
  start: number                 // epoch ms
  end: number
  title: string
  detail: string
  grp: PlanGroup | 'match'
  matchKey?: string
  targetTeam?: number
  station?: string              // "Red 2"
}

/** Where team `n` stands in a match ("Red 2"), or null. */
export function stationOf(m: MatchLite, n: number): string | null {
  const k = `frc${n}`
  const r = m.red.indexOf(k); if (r >= 0) return `Red ${r + 1}`
  const b = m.blue.indexOf(k); if (b >= 0) return `Blue ${b + 1}`
  return null
}

/**
 * Everything on `day` for `userId`: blocks they are on and whole-team blocks,
 * their scouting assignments (at the match's time), and our team's matches.
 * Sorted by start.
 */
export function personDay(args: {
  userId: string; teamNumber: number; day: string; tz: string
  blocks: PlanBlock[]; assignments: AssignmentLite[]; matches: MatchLite[]
  names?: (id: string) => string
}): DayItem[] {
  const { userId, teamNumber, day, tz } = args
  const out: DayItem[] = []
  for (const b of args.blocks) {
    if (b.day !== day) continue
    if (b.grp !== 'team' && !b.people.includes(userId)) continue
    const others = b.people.filter((p) => p !== userId).map((p) => args.names?.(p) ?? '').filter(Boolean)
    const detail = [b.location, others.length ? `with ${peopleSummary(others, 3)}` : null].filter(Boolean).join(' · ')
    out.push({ id: b.id, kind: 'block', start: Date.parse(b.starts_at), end: Date.parse(b.ends_at), title: b.title, detail, grp: b.grp })
  }
  const byKey = new Map(args.matches.map((m) => [m.key, m]))
  for (const a of args.assignments) {
    if (a.scout_id !== userId) continue
    const m = byKey.get(a.match_key)
    if (!m?.time || dateInZone(m.time * 1000, tz) !== day) continue
    const station = stationOf(m, a.target_team) ?? undefined
    out.push({
      id: `scout:${a.match_key}:${a.target_team}`, kind: 'scout', start: m.time * 1000, end: m.time * 1000 + 8 * 60_000,
      title: `Scout ${m.label}`, detail: [station, `Team ${a.target_team}`].filter(Boolean).join(' · '),
      grp: 'scouting', matchKey: m.key, targetTeam: a.target_team, station,
    })
  }
  for (const m of args.matches) {
    const st = stationOf(m, teamNumber)
    if (!st || !m.time || dateInZone(m.time * 1000, tz) !== day) continue
    out.push({ id: `match:${m.key}`, kind: 'match', start: m.time * 1000, end: m.time * 1000 + 8 * 60_000, title: `Our match ${m.label}`, detail: st, grp: 'match', matchKey: m.key, station: st })
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end || a.title.localeCompare(b.title))
}

/** What is on now (longest-running first) and the next thing to start. */
export function nowAndNext(items: DayItem[], now: number): { now: DayItem[]; next: DayItem | null } {
  const current = items.filter((i) => i.start <= now && now < i.end)
  const next = items.find((i) => i.start > now) ?? null
  return { now: current, next }
}

// ── Conflicts ─────────────────────────────────────────────────────────────────

export type Conflict = { userId: string; what: string; start: number }

/**
 * For a block being edited (times as epoch ms, its people), every other block
 * or scouting assignment that overlaps it for the same person.
 */
export function conflictsFor(args: {
  blockId: string | null; start: number; end: number; people: string[]
  blocks: PlanBlock[]; assignments: AssignmentLite[]; matches: MatchLite[]
}): Conflict[] {
  const out: Conflict[] = []
  const overlaps = (s: number, e: number) => s < args.end && args.start < e
  for (const b of args.blocks) {
    if (b.id === args.blockId) continue
    const s = Date.parse(b.starts_at), e = Date.parse(b.ends_at)
    if (!overlaps(s, e)) continue
    for (const p of b.people) if (args.people.includes(p)) out.push({ userId: p, what: b.title, start: s })
  }
  const byKey = new Map(args.matches.map((m) => [m.key, m]))
  for (const a of args.assignments) {
    if (!args.people.includes(a.scout_id)) continue
    const m = byKey.get(a.match_key)
    if (!m?.time) continue
    const s = m.time * 1000
    if (overlaps(s, s + 8 * 60_000)) out.push({ userId: a.scout_id, what: `scouting ${m.label}`, start: s })
  }
  return out.sort((x, y) => x.start - y.start)
}

/** Groups a day's scouting assignments into windows (a gap over 45 min splits). */
export function scoutingWindows(assignments: AssignmentLite[], matches: MatchLite[], day: string, tz: string): { start: number; end: number; first: string; last: string; scouts: number; matches: number }[] {
  const byKey = new Map(matches.map((m) => [m.key, m]))
  const rows = assignments
    .map((a) => ({ a, m: byKey.get(a.match_key) }))
    .filter((r): r is { a: AssignmentLite; m: MatchLite } => !!r.m?.time && dateInZone(r.m.time * 1000, tz) === day)
    .sort((x, y) => (x.m.time ?? 0) - (y.m.time ?? 0))
  const out: { start: number; end: number; first: string; last: string; scouts: Set<string>; keys: Set<string> }[] = []
  for (const r of rows) {
    const t = (r.m.time ?? 0) * 1000
    const cur = out[out.length - 1]
    if (cur && t - cur.end <= 45 * 60_000) {
      cur.end = Math.max(cur.end, t + 8 * 60_000); cur.last = r.m.label; cur.scouts.add(r.a.scout_id); cur.keys.add(r.m.key)
    } else {
      out.push({ start: t - 5 * 60_000, end: t + 8 * 60_000, first: r.m.label, last: r.m.label, scouts: new Set([r.a.scout_id]), keys: new Set([r.m.key]) })
    }
  }
  return out.map((w) => ({ start: w.start, end: w.end, first: w.first, last: w.last, scouts: w.scouts.size, matches: w.keys.size }))
}
