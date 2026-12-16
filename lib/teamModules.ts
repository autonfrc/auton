// Feature controls (migration 198; tree since 202, owner 2026-12-15). The team
// admin turns off a whole section (Chat, Competition, Parents) or single pages
// and parts in it, and the Team features one by one. This file is CONVENIENCE
// ONLY: it hides nav items, tabs, cards and sections and sends people home from
// a page whose feature is off. The control is the database (restrictive
// policies hide the rows, a trigger refuses new ones) and the Edge Functions
// (isModuleOff).
//
// A key is off when it OR its section (the part before the dot) is in the list,
// exactly like public.team_module_on_raw(). A section with no part left on
// disappears from the nav.
//
// The setting is not personal (one list per team), so it is cached under the
// team number and is safe to drop on any sign-in.
import { useEffect, useSyncExternalStore } from 'react'
import { supabase } from './supabase'
import { kv } from './kv'
import { useTeam } from './useTeam'

export type TeamModule =
  | 'chat' | 'chat.channels' | 'chat.team_leads' | 'chat.mentors' | 'chat.polls' | 'chat.announcements' | 'chat.announcement_emails'
  | 'scouting' | 'scouting.scout' | 'scouting.pick_board' | 'scouting.match_day' | 'scouting.pit_scout' | 'scouting.pit_data'
  | 'scouting.scouting_data' | 'scouting.team_lookup' | 'scouting.leaderboard' | 'scouting.assignments' | 'scouting.match_form'
  | 'parents' | 'parents.emails'
  | 'hours' | 'build_log' | 'projects' | 'budget' | 'files' | 'inventory' | 'ideas' | 'rsvps'
  | 'notifications.students'

export type FeatureItem = {
  key: TeamModule
  label: string
  description: string
  /** Owner's decision 3: turning it off hides the page; the data itself is not locked. */
  hidesPageOnly?: boolean
}
export type FeatureGroup = {
  title: string
  /** The section key that turns the whole group off (none for Team). */
  section?: TeamModule
  sectionDescription?: string
  items: FeatureItem[]
}

export const FEATURE_TREE: FeatureGroup[] = [
  {
    title: 'Chat', section: 'chat', sectionDescription: 'Every channel, polls and announcements.',
    items: [
      { key: 'chat.channels',            label: 'Channels people make', description: 'Channels made by the team, like #cad.' },
      { key: 'chat.team_leads',          label: 'Team and leads channels', description: 'The built-in team and leads channels. Leads includes student leads.' },
      { key: 'chat.mentors',             label: 'Mentors channel', description: 'The built-in channel for the team admin and mentors.' },
      { key: 'chat.polls',               label: 'Polls', description: 'Polls in every channel and on announcements.' },
      { key: 'chat.announcements',       label: 'Announcements', description: 'Announcements in the app.' },
      { key: 'chat.announcement_emails', label: 'Announcement emails', description: 'Announcements emailed to parents.' },
    ],
  },
  {
    title: 'Competition', section: 'scouting', sectionDescription: 'Every scouting and match tool.',
    items: [
      { key: 'scouting.scout',         label: 'Scout', description: 'Scouting matches, offline scouting and QR hand-off.' },
      { key: 'scouting.pick_board',    label: 'Pick Board', description: 'Pick lists and AI summaries.' },
      { key: 'scouting.match_day',     label: 'Match Day', description: 'Match Day, the day plan and the live queue.' },
      { key: 'scouting.pit_scout',     label: 'Pit Scout', description: 'Pit scouting and our robot page.' },
      { key: 'scouting.pit_data',      label: 'Pit Data', description: 'Pit and robot data stay for Pit Scout and the Leaderboard.', hidesPageOnly: true },
      { key: 'scouting.scouting_data', label: 'Scouting Data', description: 'Entries stay for Scout and the Pick Board.', hidesPageOnly: true },
      { key: 'scouting.team_lookup',   label: 'Team Lookup', description: 'Looking up any FRC team.', hidesPageOnly: true },
      { key: 'scouting.leaderboard',   label: 'Leaderboard', description: 'The scouting leaderboard.', hidesPageOnly: true },
      { key: 'scouting.assignments',   label: 'Assignments', description: 'Scouting assignments, and My Assignments on Scout.' },
      { key: 'scouting.match_form',    label: 'Match Form', description: 'Editing and publishing the match form. Scouts keep the published form.' },
    ],
  },
  {
    title: 'Parents', section: 'parents', sectionDescription: 'Parent contacts and every parent email.',
    items: [
      { key: 'parents.emails', label: 'Parent emails', description: 'Messages, meeting reminders and announcements to parents. Contacts stay.' },
    ],
  },
  {
    title: 'Notifications',
    items: [
      { key: 'notifications.students', label: 'Automated notices to students', description: 'Every in-app notification and automated email AUTON sends a student: meeting reminders, task reminders, hours decisions, assignments and the rest. Account emails (sign-in codes, password resets) and notices about a student\'s own account and role (role and permission changes, a mentor role offer) still reach them.' },
    ],
  },
  {
    title: 'Team',
    items: [
      { key: 'hours',     label: 'Hours', description: 'Clock in and out, the kiosk, hours and the leaderboard.' },
      { key: 'build_log', label: 'Build Log', description: 'Build log posts and comments.' },
      { key: 'projects',  label: 'Projects', description: 'Projects, tasks, the task board, the timeline and part requests.' },
      { key: 'budget',    label: 'Budget', description: 'Funding, expenses and categories.' },
      { key: 'files',     label: 'Files', description: 'The Files page. Project, chat and pit files follow their own feature.' },
      { key: 'inventory', label: 'Inventory', description: 'The inventory list.' },
      { key: 'ideas',     label: 'Ideas', description: 'Idea cards, their links and to-dos.' },
      { key: 'rsvps',     label: 'RSVPs', description: 'Going or not going on meetings.' },
    ],
  },
]

export const ALL_FEATURE_KEYS: TeamModule[] = FEATURE_TREE.flatMap((g) => [...(g.section ? [g.section] : []), ...g.items.map((i) => i.key)])
const KNOWN = new Set<string>(ALL_FEATURE_KEYS)
export const CHAT_KEYS = FEATURE_TREE[0].items.map((i) => i.key)
export const COMPETITION_KEYS = FEATURE_TREE[1].items.map((i) => i.key)

/** "Turn off all communication to students" (owner, 2026-12-15): editable afterwards. */
export const STUDENT_COMMS_PRESET: TeamModule[] = [
  'chat.channels', 'chat.team_leads', 'chat.polls', 'chat.announcements', 'chat.announcement_emails', 'parents.emails',
  'notifications.students',
]

/** Notices about the person's own account and role: notifications.students
 *  never turns these off (public.account_notice_kinds(), migration 203). */
export const ACCOUNT_NOTICE_KINDS = ['role_changed', 'permissions_changed', 'treasurer_appointed', 'mentor_offer'] as const

/** What the preset leaves on, worked out from the switches AFTER it ran, so
 *  the confirmation never claims something is on that the team turned off. */
export function presetStaysOn(off: readonly string[]): string[] {
  const on = (k: TeamModule) => !featureOff(off, k)
  const lines: string[] = []
  if (on('chat.mentors')) lines.push('The mentors channel')
  lines.push('Emails and notifications to the team admin and mentors (weekly check-in, mentor requests, safety alerts to the safety contacts)')
  if (on('parents')) lines.push('Parent contacts (stored, but no emails go to parents)')
  lines.push('Account emails to everyone: sign-in and sign-up codes, password resets, email changes and account deletion notices')
  lines.push('Notices about your own account and role, to each student (role and permission changes, a mentor role offer)')
  const tools: [TeamModule, string][] = [
    ['hours', 'Hours'], ['projects', 'Projects'], ['build_log', 'Build Log'], ['scouting', 'Competition'],
    ['ideas', 'Ideas'], ['files', 'Files'], ['inventory', 'Inventory'], ['rsvps', 'RSVPs'],
  ]
  const usable = ['Meetings', ...tools.filter(([k]) => k === 'scouting' ? COMPETITION_KEYS.some(on) : on(k)).map(([, l]) => l)]
  lines.push(`What students can still use in AUTON: ${usable.join(', ')}`)
  return lines
}

export function labelOf(key: TeamModule): string {
  for (const g of FEATURE_TREE) {
    if (g.section === key) return g.title
    const it = g.items.find((i) => i.key === key)
    if (it) return g.section ? `${g.title}: ${it.label}` : it.label
  }
  return key
}

/** Off when the key or its section is in the list (public.team_module_on_raw). */
export function featureOff(off: readonly string[], key: TeamModule): boolean {
  return off.includes(key) || off.includes(key.split('.')[0])
}

/** The key a chat channel belongs to (public.channel_feature). */
export function channelFeature(type: string | null | undefined): TeamModule {
  switch (type) {
    case 'announcements': return 'chat.announcements'
    case 'mentors': return 'chat.mentors'
    case 'team': case 'leads': return 'chat.team_leads'
    default: return 'chat.channels'
  }
}

/** Which keys a page needs (any one on is enough). Prefix match like BottomNav. */
const PATH_FEATURES: [string, TeamModule[]][] = [
  ['/hours', ['hours']], ['/clock-in', ['hours']],
  ['/chat', CHAT_KEYS],
  ['/project/', ['projects']],
  ['/build-log', ['build_log']],
  ['/budget', ['budget']],
  ['/parents', ['parents']],
  ['/files', ['files']],
  ['/inventory', ['inventory']],
  ['/ideas', ['ideas']],
  ['/competition', COMPETITION_KEYS],
  ['/scout', ['scouting.scout']],
  ['/match-day', ['scouting.match_day']],
  ['/picklist', ['scouting.pick_board']],
  ['/scouting-data', ['scouting.scouting_data']],
  ['/scouting-leaderboard', ['scouting.leaderboard']],
  ['/match-form', ['scouting.match_form']],
  ['/assignments', ['scouting.assignments']],
  ['/pit-scout', ['scouting.pit_scout']],
  ['/pit-data', ['scouting.pit_data']],
  ['/team-lookup', ['scouting.team_lookup']],
  ['/profile/', ['scouting.team_lookup']],
]
export function featuresForPath(pathname: string): TeamModule[] | null {
  for (const [prefix, keys] of PATH_FEATURES) {
    const bare = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix
    if (pathname === bare || pathname.startsWith(bare + '/')) {
      // '/project/' means the detail pages only; '/projects' (the tab) stays.
      if (prefix === '/project/' && pathname === '/project') continue
      return keys
    }
  }
  return null
}
/** False when every feature the page needs is off. */
export function pathAllowed(pathname: string, off: readonly string[]): boolean {
  const keys = featuresForPath(pathname)
  return !keys || keys.some((k) => !featureOff(off, k))
}

export function parseOff(v: unknown): TeamModule[] {
  return Array.isArray(v) ? (v.filter((x) => typeof x === 'string' && KNOWN.has(x)) as TeamModule[]) : []
}

// ── A tiny shared store: one list per team, shared by every screen ─────────
type State = { team: number | null; off: TeamModule[]; live: boolean }
let state: State = { team: null, off: [], live: false }
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const cacheKey = (team: number) => `auton:modules:${team}`

function set(next: State) { state = next; emit() }

export async function loadTeamModules(team: number): Promise<void> {
  if (state.team !== team) {
    let cached: TeamModule[] = []
    try { cached = parseOff(JSON.parse(kv.get(cacheKey(team)) ?? '[]')) } catch { cached = [] }
    set({ team, off: cached, live: false })
  }
  const { data, error } = await supabase.from('team_modules').select('off').eq('team_number', team).maybeSingle()
  if (error) return // offline: keep what we have
  const off = parseOff(data?.off)
  kv.set(cacheKey(team), JSON.stringify(off))
  if (state.team === team) set({ team, off, live: true })
}

export type FeatureChange = { key: TeamModule; on: boolean }

/** The team admin's switches (one or several keys). */
export async function setTeamFeatures(
  team: number, changes: Partial<Record<TeamModule, boolean>>,
): Promise<{ error: string | null; changed: FeatureChange[]; off: TeamModule[] }> {
  const { data, error } = await supabase.rpc('set_team_features', { p_team: team, p_changes: changes })
  if (error) return { error: 'Could not change that. Try again.', changed: [], off: state.off }
  const r = data as { ok?: boolean; error?: string; off?: unknown; changed?: unknown }
  if (!r?.ok) return { error: r?.error === 'not_admin' ? 'Only the team admin can change this.' : 'Could not change that. Try again.', changed: [], off: state.off }
  const off = parseOff(r.off)
  kv.set(cacheKey(team), JSON.stringify(off))
  set({ team, off, live: true })
  const changed = Array.isArray(r.changed)
    ? (r.changed as { key?: unknown; on?: unknown }[])
        .filter((c) => typeof c.key === 'string' && KNOWN.has(c.key) && typeof c.on === 'boolean')
        .map((c) => ({ key: c.key as TeamModule, on: c.on as boolean }))
    : []
  return { error: null, changed, off }
}

/** One key (kept for callers of 198's switch). Returns an error message, or null. */
export async function setTeamModule(team: number, module: TeamModule, on: boolean): Promise<string | null> {
  return (await setTeamFeatures(team, { [module]: on })).error
}

function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l) } }
const getSnapshot = () => state
const getServerSnapshot = (): State => ({ team: null, off: [], live: false })

/** The current team's switches. Everything reads as on while unknown (nothing hides on a guess). */
export function useTeamModules() {
  const { currentTeamNumber } = useTeam()
  const s = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
  useEffect(() => { if (currentTeamNumber) void loadTeamModules(currentTeamNumber) }, [currentTeamNumber])
  const off = s.team === currentTeamNumber ? s.off : []
  const isOn = (m: TeamModule) => !featureOff(off, m)
  return {
    off,
    live: s.team === currentTeamNumber && s.live,
    isOn,
    /** True when any of the keys is on (a page or section several parts share). */
    anyOn: (keys: readonly TeamModule[]) => keys.some(isOn),
    pathAllowed: (pathname: string) => pathAllowed(pathname, off),
    refresh: () => (currentTeamNumber ? loadTeamModules(currentTeamNumber) : Promise.resolve()),
  }
}
