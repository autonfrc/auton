// Public AI team overviews (owner's decision 2026-11-11, plan B; migration 169).
//
// One shared definition of the prompt and the request, used by
// generate-team-overview (on demand, one team) and team-overview-batch (the
// monthly Message Batch for every team, plus the admin spot-check).
//
// What the model sees: public team facts only, the same fields the on-demand
// overview has always used: team number and name, location, rookie year,
// school and full registered name (FIRST), and one season's EPA and world rank
// (Statbotics). No member, user, email or team-internal data.

import { type ApiMessage, replyText } from './anthropic.ts'
export { ANTHROPIC_API, anthropicHeaders, type ApiMessage, createMessage } from './anthropic.ts'

export const OVERVIEW_MODEL = 'claude-haiku-5-5'
// Haiku 5.5 thinks by default (adaptive); effort is the lever. A short public
// blurb needs little: low. max_tokens leaves room for thinking plus the text.
export const OVERVIEW_EFFORT = 'low'
export const OVERVIEW_MAX_TOKENS = 2048

export const OVERVIEW_TTL_DAYS = 35
export const OVERVIEW_TTL_MS = OVERVIEW_TTL_DAYS * 24 * 60 * 60 * 1000
// New on-demand overviews one team may cause per 24 hours.
export const OVERVIEWS_PER_TEAM_PER_DAY = 20
// Longest text stored; a longer reply means the model ignored the brief.
export const OVERVIEW_MAX_CHARS = 1500

// Team numbers the app treats as real FRC teams (fixtures are 900000+).
export function validTargetTeam(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n < 900000
}

export type TeamFacts = {
  team_number: number
  name: string
  city: string | null
  state_prov: string | null
  country: string | null
  rookie_year: number | null
  school_name?: string | null
  name_full?: string | null
  season?: number | null
  epa?: number | null
  rank?: number | null
  team_count?: number | null
}

export type SeasonStats = { epa: number | null; rank: number | null; team_count: number | null }

// Statbotics v3 team_year: epa.total_points is a number (older payloads had
// { mean }), the world rank is epa.ranks.total. The pre-169 prompt read
// epa.mean and rank, which do not exist, so it always said "N/A".
export function statsFromStatbotics(p: unknown): SeasonStats | null {
  if (!p || typeof p !== 'object') return null
  const epa = (p as Record<string, unknown>).epa as Record<string, unknown> | undefined
  if (!epa || typeof epa !== 'object') return null
  const tp = epa.total_points as unknown
  const value = typeof tp === 'number' ? tp
    : (tp && typeof tp === 'object' && typeof (tp as Record<string, unknown>).mean === 'number')
      ? (tp as Record<string, number>).mean : null
  const total = ((epa.ranks as Record<string, unknown> | undefined)?.total ?? null) as Record<string, unknown> | null
  const rank = typeof total?.rank === 'number' ? total.rank : null
  const count = typeof total?.team_count === 'number' ? total.team_count : null
  if (value === null && rank === null) return null
  return { epa: value === null ? null : Math.round(value * 10) / 10, rank, team_count: count }
}

// FIRST's registered name is "Sponsor A/Sponsor B/...&School". The sponsor
// names, as a readable list (the school is its own fact). Nothing is added,
// and only ORGANIZATIONS pass (owner's rule, 2026-11-11): FIRST registrations
// also name individual donors and families ("Greg & Gloria Shean", "The Gu
// Family"), and an overview must never name a private person. When a name
// cannot be told apart from a person's, it is left out.
export function sponsorsFromFullName(full: string | null | undefined, school: string | null | undefined): string[] {
  if (!full) return []
  const amp = full.lastIndexOf('&')
  const head = amp > 0 && school && full.slice(amp + 1).trim() === school.trim() ? full.slice(0, amp) : full
  return head.split('/').map((s) => s.trim())
    .filter((s) => s && s !== school && s !== 'Family/Community' && isOrganizationName(s))
}

// Words that only an organization's name contains.
const ORG_WORDS = new Set([
  'inc', 'incorporated', 'llc', 'llp', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company', 'companies', 'gmbh', 'plc',
  'foundation', 'fund', 'trust', 'endowment', 'university', 'college', 'school', 'schools', 'district', 'academy', 'institute',
  'club', 'association', 'society', 'council', 'commission', 'department', 'office', 'agency', 'ministry', 'government', 'city',
  'county', 'township', 'center', 'centre', 'laboratory', 'laboratories', 'lab', 'labs', 'group', 'bank', 'union', 'cooperative',
  'health', 'healthcare', 'hospital', 'medical', 'clinic', 'systems', 'solutions', 'services', 'technologies', 'technology',
  'industries', 'industrial', 'manufacturing', 'engineering', 'engineers', 'products', 'specialties', 'plating', 'machining',
  'machine', 'machines', 'motors', 'automotive', 'electric', 'electronics', 'energy', 'utilities', 'network', 'networks',
  'communications', 'media', 'software', 'robotics', 'research', 'consulting', 'partners', 'associates', 'enterprises', 'holdings',
  'properties', 'realty', 'construction', 'builders', 'supply', 'supplies', 'stores', 'pizza', 'restaurant',
  'cafe', 'bakery', 'brewing', 'beverages', 'foods', 'farms', 'vineyards', 'winery', 'insurance', 'financial', 'capital',
  'investment', 'investments', 'rotary', 'kiwanis', 'lions', 'legion', 'hosting', 'aerospace', 'defense', 'airlines',
  'federation', 'league', 'chamber', 'studios', 'printing', 'fabrication', 'welding', 'instruments',
  'chemical', 'pharmaceuticals', 'sciences', 'logistics', 'transport', 'transportation', 'global', 'international', 'national',
  'fcu', 'credit', 'motorsports', 'aviation', 'dynamics', 'controls', 'metals', 'plastics', 'packaging',
])
// Surnames that are also organization words (Power, Steel, Church, Market,
// Design...) are deliberately not in ORG_WORDS.
const PERSON_MARKERS = /\b(family|families|parents|alumni|grandparents|friends|mr|mrs|ms|dr|jr|sr|ii|iii|iv|memory|memorial|honor|honour|in loving)\b/i

export function isOrganizationName(raw: string): boolean {
  const s = raw.trim().replace(/\s+/g, ' ')
  if (!s || s.length > 80) return false
  if (PERSON_MARKERS.test(s)) return false
  const words = s.split(' ')
  // One word: a brand or an acronym (Apple, NVIDIA, Tube-Mac, PG&E); a person
  // is never listed by one name.
  if (words.length === 1) return /[A-Za-z]/.test(s)
  const lower = words.map((w) => w.toLowerCase().replace(/[^a-z']/g, ''))
  if (lower.some((w) => ORG_WORDS.has(w) || /tech$/.test(w))) return true
  // A 3+ letter acronym among the words (DMG Mori), unless every word is in
  // capitals (a name typed in caps). Two letters (AJ Smith) can be initials.
  const acronym = (w: string) => /^[A-Z][A-Z0-9&-]{2,5}$/.test(w)
  if (words.some(acronym) && !words.every((w) => /^[A-Z]{2,}$/.test(w))) return true
  // Anything else with two or more words could be a person: left out.
  return false
}

const COMMUNITY = 'Family/Community'
export const NO_RATING_FACT = 'Rating: no EPA rating is available for this team'
export const NO_RATING_SENTENCE = 'No rating is available for this team yet.'
const MAX_SPONSORS = 8

// One line of facts per field, in a fixed order, only for fields we have.
function factLines(f: TeamFacts): string[] {
  const location = [f.city, f.state_prov, f.country].filter(Boolean).join(', ')
  const lines = [
    `Team number: ${f.team_number}`,
    `Team name: ${f.name}`,
    `Location: ${location || 'unknown'}`,
  ]
  if (f.rookie_year) lines.push(`First FRC season (rookie year): ${f.rookie_year}`)
  if (f.school_name === COMMUNITY) lines.push('Organization: a community-based team (not tied to one school)')
  else if (f.school_name) lines.push(`School: ${f.school_name}`)
  const sponsors = sponsorsFromFullName(f.name_full, f.school_name)
  if (sponsors.length) {
    const shown = sponsors.slice(0, MAX_SPONSORS).join('; ')
    const more = sponsors.length > MAX_SPONSORS ? ` (and ${sponsors.length - MAX_SPONSORS} more)` : ''
    lines.push(`Sponsors named in its FIRST registration: ${shown}${more}`)
  }
  if (f.season && (f.epa != null || f.rank != null)) {
    const parts: string[] = []
    if (f.epa != null) parts.push(`EPA (Statbotics expected points added) ${f.epa}`)
    if (f.rank != null) parts.push(`world EPA rank ${f.rank}${f.team_count ? ` of ${f.team_count} teams` : ''}`)
    lines.push(`${f.season} season: ${parts.join(', ')}`)
  } else {
    // Owner, 2026-12-08: say so rather than leave the rating out silently.
    lines.push(NO_RATING_FACT)
  }
  return lines
}

export function buildOverviewPrompt(f: TeamFacts): string {
  return `Write a short public profile for FRC (FIRST Robotics Competition) team ${f.team_number} from these facts:

${factLines(f).map((l) => `- ${l}`).join('\n')}

Rules:
- Use only the facts above. Do not add awards, championships, event wins, records, history, members, sponsors, mentors, programs or anything else that is not listed, even if you think you know it.
- 2 to 4 sentences. Fewer facts means fewer sentences; do not pad.
- Positive, factual tone for a public team page. Plain prose only: no markdown, no headings, no lists, no bold.
- FIRST is said "first", so write "a FIRST Robotics Competition team", never "an FIRST".
- Do not mention specific match results or alliance picks.${f.epa == null && f.rank == null ? `
- No rating is available: end with exactly this sentence: "${NO_RATING_SENTENCE}" Do not guess a rating.` : ''}`
}

// The stored overview, ending with the no-rating sentence when the facts had no
// rating and the model left it out.
export function withRatingNote(text: string, f: TeamFacts): string {
  if (f.epa != null || f.rank != null) return text
  return /no rating/i.test(text) ? text : `${text.trimEnd()} ${NO_RATING_SENTENCE}`
}

// The prompt production used before 169, kept only so the admin spot-check can
// compare against it. It is never sent by the live paths.
export function legacyOverviewPrompt(f: TeamFacts): string {
  const location = [f.city, f.state_prov, f.country].filter(Boolean).join(', ')
  const statsLine = f.season && (f.epa != null || f.rank != null)
    ? `${f.season} season — EPA: ${f.epa ?? 'N/A'}, World rank: ${f.rank ?? 'N/A'}`
    : ''
  const schoolLine = f.school_name ? `School: ${f.school_name}.` : ''
  const fullName = f.name_full && f.name_full !== f.name ? `Full registered name: ${f.name_full}.` : ''
  return `Write a concise 3-5 sentence public profile for FRC Team ${f.team_number}, known as "${f.name}".
Location: ${location || 'unknown'}.${f.rookie_year ? ` Rookie year: ${f.rookie_year}.` : ''}
${schoolLine}${fullName}
${statsLine}
Write in a positive, factual tone for a public team profile page. Plain prose only — no markdown, no headers (never start a line with #), no bullet points, no bold. Do not mention specific match results or alliance picks.`
}

// The Messages API request for one overview. No temperature/top_p/top_k
// (Haiku 5.5 refuses non-default sampling), no prefill.
export function overviewParams(prompt: string, model = OVERVIEW_MODEL): Record<string, unknown> {
  if (model.startsWith('claude-haiku-4-5')) {
    // Spot-check comparison only: the previous model, as production called it.
    return { model, max_tokens: 300, messages: [{ role: 'user', content: prompt }] }
  }
  return {
    model,
    max_tokens: OVERVIEW_MAX_TOKENS,
    output_config: { effort: OVERVIEW_EFFORT },
    messages: [{ role: 'user', content: prompt }],
  }
}

// The overview text from a Messages API response, or null when there is none
// worth storing (refusal, cut off, empty, too long). See replyText.
export function overviewText(msg: ApiMessage | null | undefined): string | null {
  return replyText(msg, OVERVIEW_MAX_CHARS)
}

export function overviewRow(teamNumber: number, content: string, season: number | null, model: string, now = new Date()) {
  return {
    team_number: teamNumber,
    content,
    season: season ?? now.getUTCFullYear(),
    model,
    generated_at: now.toISOString(),
    expires_at: new Date(now.getTime() + OVERVIEW_TTL_MS).toISOString(),
  }
}

export function customIdFor(team: number): string { return `team-${team}` }
export function teamFromCustomId(id: unknown): number | null {
  const m = typeof id === 'string' ? /^team-(\d{1,6})$/.exec(id) : null
  const n = m ? Number(m[1]) : NaN
  return validTargetTeam(n) ? n : null
}
