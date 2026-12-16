// Tests for the AI team overview helpers (migration 169).
// Run: npm run test:functions (Deno via npx; Deno is not installed on PATH here)
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import {
  buildOverviewPrompt, customIdFor, OVERVIEW_MAX_CHARS, OVERVIEW_MODEL, OVERVIEW_TTL_DAYS, overviewParams,
  isOrganizationName, overviewRow, overviewText, sponsorsFromFullName, statsFromStatbotics, teamFromCustomId, validTargetTeam,
} from '../_shared/teamOverview.ts'

const facts = {
  team_number: 4456, name: 'Example Bots', city: 'Springfield', state_prov: 'Ohio', country: 'USA',
  rookie_year: 2013, school_name: 'Springfield High School', name_full: 'Example Robotics Foundation&Springfield High School',
  season: 2026, epa: 31.4, rank: 812, team_count: 3724,
}

Deno.test('prompt lists only the public facts it was given', () => {
  const p = buildOverviewPrompt(facts)
  for (const s of ['4456', 'Example Bots', 'Springfield, Ohio, USA', '(rookie year): 2013', 'School: Springfield High School',
    'Sponsors named in its FIRST registration: Example Robotics Foundation', 'EPA', '31.4', '812 of 3724']) {
    assert(p.includes(s), `missing ${s}`)
  }
  assert(p.includes('Use only the facts above'))
  const bare = buildOverviewPrompt({ team_number: 1, name: 'A', city: null, state_prov: null, country: null, rookie_year: null })
  // No stats: no season line, and the prompt says no rating is available
  // instead of leaving it out silently (owner, 2026-12-08).
  assert(!bare.includes('season:'), 'no stats line without stats')
  assert(bare.includes('no EPA rating is available'), 'says no rating is available')
  assert(!bare.includes('School'), 'no school line without a school')
  assert(bare.includes('Location: unknown'))
})

Deno.test('registered name becomes a sponsor list; community teams say so', () => {
  assertEquals(sponsorsFromFullName('GM/Motorola/HWDSB&Orchard Park Secondary School', 'Orchard Park Secondary School'), ['GM', 'Motorola', 'HWDSB'])
  assertEquals(sponsorsFromFullName('Littleton STEM Educational Foundation/Patriot Beverages/ZOLL&Family/Community', 'Family/Community'),
    ['Littleton STEM Educational Foundation', 'Patriot Beverages', 'ZOLL'])
  assertEquals(sponsorsFromFullName('St John\'s College High School', 'St John\'s College High School'), [])
  assertEquals(sponsorsFromFullName(null, null), [])
  const p = buildOverviewPrompt({ team_number: 6328, name: 'MA', city: 'Littleton', state_prov: 'MA', country: 'USA', rookie_year: 2017, school_name: 'Family/Community' })
  assert(p.includes('community-based team') && !p.includes('School:'))
  const many = buildOverviewPrompt({ ...facts, name_full: Array.from({ length: 12 }, (_, i) => `S${i}`).join('/') + '&Springfield High School' })
  assert(many.includes('S7 (and 4 more)') && !many.includes('S8'))
})

// Real sponsor names from FIRST registrations (spot-check, 2026-11-11).
const ORGS = ['Apple', 'Bayer Fund', 'Intuitive Foundation', 'NVIDIA', 'NASA Ames Research Center', 'West Coast Products', 'Fabworks',
  'Swerve Drive Specialties', 'Vivid-Hosting', 'AMEX Plating', 'Johnson & Johnson MedTech', 'Gene Haas Foundation', 'CodeRabbit',
  'General Motors', 'Barlow Manufacturing', 'GoBeyond Group', 'Niagara-on-the-Lake Rotary Club', 'Davis Joint Unified School District',
  'TechnipFMC', 'Sutter Health', 'UC Davis Office of the Chancellor', "Woodstock's Pizza", 'BAE', 'DMG Mori', 'M.CUBED',
  'Far Western Anthropological Research Group', 'Larry Walker Associates', 'Tube-Mac', 'GM', 'PG&E', "Winona Men's Club", 'HWDSB',
  'Capricorn Investment Group', 'CGB Enterprises', 'Littleton STEM Educational Foundation', 'Patriot Beverages', 'ZOLL',
  'JAMY Properties', 'Sandia National Labs', 'T-Mobile Foundation', 'Texas Instruments', 'Texas Workforce Commission']
// Individuals and families (real ones from the same lists, then made-up ones).
const PEOPLE = ['Greg & Gloria Shean', 'The Gu Family', 'Clifford I. Anderson', 'Moyle-Marchand Family', 'Dan Tolson Handyman',
  '1678 Parents & Alumni', 'Philleo Family Fund', 'Kurtural Family Vineyards',
  'John Smith', 'Jane & John Doe', 'Mr. and Mrs. Lee', 'Dr. Alan Turing', 'The Patel Family', "Sarah O'Connor", 'Robert McDonald',
  'In memory of Joe Bloggs', 'Kim Nguyen', 'Maria de la Cruz', 'J. R. Smith', 'JOHN SMITH', 'AJ Smith', 'LeBron James',
  'JaVale McGee', 'Christian Power', 'Alonzo Church', 'Robert Smith Jr', 'Thomas Wright III', 'Ana María López García']

Deno.test('sponsor filter keeps organizations and never passes a person', () => {
  for (const s of ORGS) assert(isOrganizationName(s), `dropped organization: ${s}`)
  for (const s of PEOPLE) assert(!isOrganizationName(s), `kept a person: ${s}`)
  const kept = sponsorsFromFullName('NASA Ames Research Center/Greg & Gloria Shean/Apple/The Gu Family&Bellarmine College Preparatory',
    'Bellarmine College Preparatory')
  assertEquals(kept, ['NASA Ames Research Center', 'Apple'])
  assert(!buildOverviewPrompt({ ...facts, name_full: 'Apple/Greg & Gloria Shean&Springfield High School' }).includes('Shean'))
})

Deno.test('request has no sampling parameters or prefill on Haiku 5.5', () => {
  const params = overviewParams('hi')
  assertEquals(params.model, OVERVIEW_MODEL)
  assertEquals(OVERVIEW_MODEL, 'claude-haiku-5-5')
  for (const k of ['temperature', 'top_p', 'top_k', 'thinking', 'fallbacks', 'stream']) assert(!(k in params), k)
  const msgs = params.messages as { role: string }[]
  assertEquals(msgs[msgs.length - 1].role, 'user')
  assertEquals((params.output_config as { effort: string }).effort, 'low')
})

Deno.test('text is read by block type, after thinking blocks', () => {
  const t = overviewText({
    stop_reason: 'end_turn',
    content: [{ type: 'thinking', text: undefined }, { type: 'text', text: '# Team 4456\nExample Bots is a **team** from Ohio.' }],
  })
  assertEquals(t, 'Example Bots is a team from Ohio.')
})

Deno.test('refusals, truncation and empty or oversized replies are not stored', () => {
  assertEquals(overviewText({ stop_reason: 'refusal', content: [{ type: 'text', text: 'x' }] }), null)
  assertEquals(overviewText({ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'half a sen' }] }), null)
  assertEquals(overviewText({ stop_reason: 'end_turn', content: [{ type: 'thinking' }] }), null)
  assertEquals(overviewText({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'a'.repeat(OVERVIEW_MAX_CHARS + 1) }] }), null)
  assertEquals(overviewText(null), null)
})

Deno.test('Statbotics v3 payload gives EPA and world rank', () => {
  assertEquals(statsFromStatbotics({ epa: { total_points: 168.214, ranks: { total: { rank: 181, team_count: 3724 } } } }),
    { epa: 168.2, rank: 181, team_count: 3724 })
  assertEquals(statsFromStatbotics({ epa: { total_points: { mean: 20 } } }), { epa: 20, rank: null, team_count: null })
  assertEquals(statsFromStatbotics({ epa: { mean: 5 }, rank: 3 }), null) // the shape the old prompt wrongly read
  assertEquals(statsFromStatbotics(null), null)
})

Deno.test('stored rows expire after 35 days', () => {
  const now = new Date('2026-11-11T00:00:00Z')
  const row = overviewRow(4456, 'text', null, OVERVIEW_MODEL, now)
  assertEquals(row.season, 2026)
  assertEquals(new Date(row.expires_at).getTime() - now.getTime(), OVERVIEW_TTL_DAYS * 86400000)
  assertEquals(row.model, 'claude-haiku-5-5')
})

Deno.test('custom ids round-trip and reject anything else', () => {
  assertEquals(teamFromCustomId(customIdFor(254)), 254)
  assertEquals(teamFromCustomId('team-999999'), null)
  assertEquals(teamFromCustomId('team-0'), null)
  assertEquals(teamFromCustomId('team-12;drop'), null)
  assertEquals(teamFromCustomId(42), null)
  assert(validTargetTeam(11527) && !validTargetTeam(900040) && !validTargetTeam(1.5) && !validTargetTeam('254'))
})

Deno.test('scouting summary: Haiku 5.5 at effort low, no sampling, reply read by type', async () => {
  const { summaryParams, summaryText, SUMMARY_MODEL, buildSummaryPrompt } = await import('../_shared/aiSummaryPrompt.ts')
  const p = summaryParams('hi')
  assertEquals(SUMMARY_MODEL, 'claude-haiku-5-5')
  assertEquals(p.model, 'claude-haiku-5-5')
  assertEquals((p.output_config as { effort: string }).effort, 'low')
  for (const k of ['temperature', 'top_p', 'top_k', 'thinking', 'fallbacks', 'system']) assert(!(k in p), k)
  assertEquals(summaryText({ stop_reason: 'end_turn', content: [{ type: 'thinking' }, { type: 'text', text: 'A **steady** team.' }] }), 'A steady team.')
  assertEquals(summaryText({ stop_reason: 'refusal', content: [{ type: 'text', text: 'x' }] }), null)
  assertEquals(summaryText({ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'half' }] }), null)
  const prompt = buildSummaryPrompt(900101, [{ match_key: 'm1', data: { a: 1 } }], null, { strength: 'fast', compatibility: 'yes' })
  assert(prompt.includes('Match m1: {"a":1}') && prompt.includes('No Statbotics data available.') && prompt.includes('Compatibility: would pick'))
})
