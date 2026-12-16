import { fetchFormVersions, fetchMyAssignments, fetchOwnMemberships, fetchSeasonConfig } from './queries'
import { offlineCapable } from './registerServiceWorker'
import { deviceUserId, storedSessionUserId } from './session'
import { hasSigningKey, refreshSigningKey } from './signing'
import { clearOfflineExcept, keep, offlineKey, recall } from './store'

// Offline scouting works from sign-in itself (owner, 2026-11-30): "sign in before you
// leave" must hold even if the app is closed right after. Signing in keeps what a
// scout needs (the same data the Scout page keeps, for this person only): their
// membership, the season config, the team's published forms, their own assignments
// and their signing key. Sign-in waits for it at most SIGN_IN_PATIENCE_MS
// (lib/postSignIn.ts), so once Home is on screen the app can be closed. A later
// start of the app repeats it when it never finished, is over an hour old or was for
// another team.

export const SIGN_IN_PATIENCE_MS = 2500
const FRESH_MS = 60 * 60 * 1000
type Done = { at: number; team: number }

let running: { userId: string; p: Promise<void> } | null = null
let generation = 0

export function prepareOffline(userId: string): Promise<void> {
  // A late call for someone who signed out must not end the current person's run.
  if (!userId || storedSessionUserId() !== userId) return Promise.resolve()
  if (running?.userId === userId) return running.p
  const gen = ++generation
  const p: Promise<void> = run(userId, gen).catch(() => { /* the next start of the app tries again */ })
    .then(() => { if (running?.p === p) running = null })
  running = { userId, p }
  return p
}

/** Nobody signed in any more: a run still waiting for answers keeps nothing from here on. */
export function cancelPrepare(): void { generation++; running = null }

async function run(userId: string, gen: number): Promise<void> {
  const kept = async (team: number | null, name: string) => (await recall<unknown>(offlineKey(userId, team, name)))?.v
  const last = (await kept(null, 'prepared_at')) as Done | undefined
  if (last && last.at <= Date.now() && Date.now() - last.at < FRESH_MS
    && activeTeam(await kept(null, 'memberships')) === last.team) return

  // Only while this is still the current run, for the person signed in on this device.
  const keepMine = async (team: number | null, name: string, v: unknown) => {
    if ((await deviceUserId()) !== userId || gen !== generation) throw new Error('signed out')
    await keep(offlineKey(userId, team, name), v)
  }
  const save = async (team: number | null, name: string, q: PromiseLike<{ data: unknown; error: unknown }>) => {
    const { data, error } = await q
    if (error || data === null || data === undefined) throw new Error('not kept')
    await keepMine(team, name, data)
    return data
  }

  try {
    // Nothing more for a pending mentor or an account with no team (no key is created either).
    const team = activeTeam(await save(null, 'memberships', fetchOwnMemberships(userId)))
    if (!team) return
    const done = await Promise.allSettled([
      save(null, 'season_config:latest', fetchSeasonConfig()),
      save(team, 'form_versions', fetchFormVersions(team)),
      save(team, 'my_assignments', fetchMyAssignments(team, userId)),
      refreshSigningKey(userId).then((ok) => { if (!ok) throw new Error('no key') }),
    ])
    if (done.some((r) => r.status === 'rejected')) return
    // Marked done only with everything still there (a sign-out in between purged it).
    for (const [t, n] of [[null, 'memberships'], [null, 'season_config:latest'], [team, 'form_versions'], [team, 'my_assignments']] as const) {
      if ((await kept(t, n)) === undefined) return
    }
    if (!(await hasSigningKey(userId))) return
    await keepMine(team, 'ready_at', Date.now())
    await keepMine(null, 'prepared_at', { at: Date.now(), team } satisfies Done)
  } finally {
    // Signed out (or someone else signed in) while this ran: nothing of it stays.
    const now = await deviceUserId().catch(() => null)
    if (now !== userId) await clearOfflineExcept(now)
  }
}

function activeTeam(rows: unknown): number | null {
  return Array.isArray(rows) ? (rows as { team_number: number; role: string }[]).find((m) => m.role !== 'pending_mentor')?.team_number ?? null : null
}

/** For the sign-in forms: the kept data and the app's own files, or the time limit. */
export async function offlineReadyAfterSignIn(userId: string): Promise<void> {
  const files = offlineCapable() ? navigator.serviceWorker.ready.then(() => {}, () => {}) : Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((r) => { timer = setTimeout(r, SIGN_IN_PATIENCE_MS) })
  await Promise.race([Promise.all([prepareOffline(userId), files]), late])
  clearTimeout(timer)
}
