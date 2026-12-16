// Tests for the Edge Function side of the 2026-11-08 security audit fixes.
// Run: npm run test:functions (Deno via npx; Deno is not installed on PATH here)
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import {
  DEFAULT_GLOBAL_DAILY_CAP as PARENT_EMAILS_ALL_TEAMS_PER_DAY,
  DEFAULT_TEAM_DAILY_CAP as PARENT_EMAILS_PER_TEAM_PER_DAY,
  overBudget,
  overBudgetMessage,
  parentEmailAllowance,
  parentEmailLimits,
} from '../_shared/parentEmailQuota.ts'
import { AI_SUMMARIES_PER_TEAM_PER_DAY, parseEventKey, validSeason } from '../_shared/aiSummaryRules.ts'
import { withCors } from '../_shared/cors.ts'
import { clientError } from '../_shared/errors.ts'

type Row = { actor_id: string; detail: Record<string, unknown>; created_at: string }

// A stand-in for the service-role client: from('audit_log').select().eq().gte().limit()
function fakeAdmin(rows: Row[], error: unknown = null) {
  const q = { select: () => q, eq: () => q, gte: () => q, limit: () => Promise.resolve({ data: rows, error }) }
  return { from: () => q }
}
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const row = (actor: string, team: number, attempted: number, source: string, minAgo: number): Row =>
  ({ actor_id: actor, detail: { team_number: team, attempted, source }, created_at: ago(minAgo) })

// ── M1 ──────────────────────────────────────────────────────────────────────
Deno.test('M1 attack: a student cannot send past the team daily cap', async () => {
  const admin = fakeAdmin([row('u1', 1001, PARENT_EMAILS_PER_TEAM_PER_DAY, 'parent_email', 120)])
  const a = await parentEmailAllowance(admin, 1001, 'u2')
  assert(a.ok)
  assertEquals(a.remaining, 0)
  assertEquals(overBudget(0, 1, PARENT_EMAILS_PER_TEAM_PER_DAY).status, 429)
})

Deno.test('M1 attack: all teams together cannot pass the platform cap', async () => {
  const admin = fakeAdmin([row('u9', 2002, PARENT_EMAILS_ALL_TEAMS_PER_DAY - 5, 'parent_email', 300)])
  const a = await parentEmailAllowance(admin, 1001, 'u1')
  assert(a.ok)
  assertEquals(a.remaining, 5)
})

Deno.test('M1 attack: the same sender is held to the cooldown', async () => {
  const admin = fakeAdmin([row('u1', 1001, 1, 'parent_email', 3)])
  const a = await parentEmailAllowance(admin, 1001, 'u1')
  assert(!a.ok)
  if (!a.ok) assertEquals(a.code, 'parent_email_cooldown')
})

Deno.test('M1 legit: a first send of the day is allowed in full', async () => {
  const a = await parentEmailAllowance(fakeAdmin([]), 1001, 'u1')
  assert(a.ok)
  assertEquals(a.remaining, Math.min(PARENT_EMAILS_PER_TEAM_PER_DAY, PARENT_EMAILS_ALL_TEAMS_PER_DAY))
})

Deno.test('M1 legit: announcement emails have no per-person cooldown', async () => {
  const a = await parentEmailAllowance(fakeAdmin([row('u1', 1001, 1, 'parent_email', 1)]), 1001, null)
  assert(a.ok)
})

Deno.test('M1: a database error refuses rather than sending blind', async () => {
  const a = await parentEmailAllowance(fakeAdmin([], { message: 'boom' }), 1001, 'u1')
  assert(!a.ok)
})

Deno.test('M1: the sender sees the limit in plain words', () => {
  assertEquals(overBudgetMessage(42, 30, 30), "This would email 42 parents; today's limit is 30.")
  assertEquals(overBudgetMessage(42, 12, 30), 'This would email 42 parents; only 12 more can go out today (the limit is 30).')
  assertEquals(overBudgetMessage(1, 0, 30), "This would email 1 parent, but today's limit of 30 has been reached. Try again tomorrow.")
})

Deno.test('M1: the caps come from function secrets, with safe defaults', async () => {
  const names = ['PARENT_EMAIL_TEAM_DAILY_CAP', 'PARENT_EMAIL_GLOBAL_DAILY_CAP', 'PARENT_EMAIL_COOLDOWN_MINUTES']
  try {
    assertEquals(parentEmailLimits(), { teamDaily: 30, globalDaily: 50, cooldownMinutes: 10 })
    Deno.env.set('PARENT_EMAIL_TEAM_DAILY_CAP', '500')
    Deno.env.set('PARENT_EMAIL_GLOBAL_DAILY_CAP', '2000')
    Deno.env.set('PARENT_EMAIL_COOLDOWN_MINUTES', '0')
    assertEquals(parentEmailLimits(), { teamDaily: 500, globalDaily: 2000, cooldownMinutes: 0 })
    // cooldown 0 = off: an immediate second send is allowed
    const a = await parentEmailAllowance(fakeAdmin([row('u1', 1001, 1, 'parent_email', 1)]), 1001, 'u1')
    assert(a.ok)
    if (a.ok) assertEquals(a.teamLimit, 500)
    // junk falls back to the default; a zero cap is not allowed
    Deno.env.set('PARENT_EMAIL_TEAM_DAILY_CAP', 'lots')
    Deno.env.set('PARENT_EMAIL_GLOBAL_DAILY_CAP', '0')
    Deno.env.set('PARENT_EMAIL_COOLDOWN_MINUTES', '-5')
    assertEquals(parentEmailLimits(), { teamDaily: 30, globalDaily: 50, cooldownMinutes: 10 })
  } finally {
    for (const n of names) Deno.env.delete(n)
  }
})

// ── M2 ──────────────────────────────────────────────────────────────────────
Deno.test('M2 attack: junk event keys are refused before any lookup', () => {
  for (const k of ['x', '2026', 'ZZZ', '2026casj; drop', 'a'.repeat(40), 7, {}, '2026CASJ']) {
    assertEquals(parseEventKey(k), null, `should refuse ${JSON.stringify(k)}`)
  }
})

Deno.test('M2 legit: real keys, the preseason sentinel and no key pass', () => {
  assertEquals(parseEventKey('2026casj'), '2026casj')
  assertEquals(parseEventKey('2026cmptx'), '2026cmptx')
  assertEquals(parseEventKey('preseason'), 'preseason')
  assertEquals(parseEventKey(undefined), undefined)
  assertEquals(parseEventKey(''), undefined)
  assert(validSeason(2026, new Date('2026-11-08')))
  assert(!validSeason(1800) && !validSeason(2999) && !validSeason(2026.5))
  assertEquals(AI_SUMMARIES_PER_TEAM_PER_DAY, 30)
})

// ── L3 ──────────────────────────────────────────────────────────────────────
const handler = withCors(() => new Response('{}', { headers: { 'Access-Control-Allow-Origin': '*' } }))

Deno.test('L3 attack: another site gets no CORS permission', async () => {
  const res = await handler(new Request('https://x/fn', { method: 'POST', headers: { Origin: 'https://evil.example' } }))
  assertEquals(res.headers.get('Access-Control-Allow-Origin'), null)
  const pre = await handler(new Request('https://x/fn', { method: 'OPTIONS', headers: { Origin: 'https://autonfrc.com' } }))
  assertEquals(pre.headers.get('Access-Control-Allow-Origin'), null)
})

Deno.test('L3 legit: the app origin is allowed; server calls are unaffected', async () => {
  const res = await handler(new Request('https://x/fn', { method: 'POST', headers: { Origin: 'https://app.autonfrc.com' } }))
  assertEquals(res.headers.get('Access-Control-Allow-Origin'), 'https://app.autonfrc.com')
  const pre = await handler(new Request('https://x/fn', { method: 'OPTIONS', headers: { Origin: 'https://app.autonfrc.com' } }))
  assertEquals(pre.headers.get('Access-Control-Allow-Origin'), 'https://app.autonfrc.com')
  const server = await handler(new Request('https://x/fn', { method: 'POST' }))
  assertEquals(server.status, 200)
})

// ── L4 ──────────────────────────────────────────────────────────────────────
Deno.test('L4: database details never reach the client', () => {
  assertEquals(clientError({ message: 'new row for relation "messages" violates check constraint "messages_body_len"', code: '23514' }, 'Could not send.', 't'), 'Could not send.')
  assertEquals(clientError({ message: 'Content not allowed: profanity' }, 'x', 't'), 'Content not allowed: profanity')
  assertEquals(clientError({ message: 'AUTON_TEAM_READ_ONLY: Team 1 has no adult' }, 'x', 't'), 'AUTON_TEAM_READ_ONLY: Team 1 has no adult')
})

// T7 (2026-11-19): a file's type must fit its extension.
import { mimeFitsExtension } from '../_shared/teamFileRules.ts'
Deno.test('T7 attack: a .jpg sent as octet-stream, or a .png sent as a PDF, is refused', () => {
  assertEquals(mimeFitsExtension('application/octet-stream', 'jpg'), false)
  assertEquals(mimeFitsExtension('application/pdf', 'png'), false)
  assertEquals(mimeFitsExtension('image/jpeg', 'exe'), false)
})
Deno.test('T7 legit: real types and CAD files sent as octet-stream are accepted', () => {
  assertEquals(mimeFitsExtension('image/jpeg', 'JPG'), true)
  assertEquals(mimeFitsExtension('application/octet-stream', 'step'), true)
  assertEquals(mimeFitsExtension('application/octet-stream', 'sldprt'), true)
  assertEquals(mimeFitsExtension('text/csv', 'csv'), true)
})
