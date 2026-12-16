// The scouting-summary prompt and request (generate-ai-summary; also
// team-overview-batch's summary_spot_check, so a spot-check sends exactly what
// production sends). Model: Claude Haiku 5.5 at effort low since 2026-11-11
// (owner's decision after docs/ai-summary-spot-check.md; was Haiku 4.5).
import { type ApiMessage, replyText } from './anthropic.ts'

export const SUMMARY_MODEL = 'claude-haiku-5-5'
export const SUMMARY_EFFORT = 'low'
// Room for adaptive thinking plus a 3-5 sentence read.
export const SUMMARY_MAX_TOKENS = 2048
export const SUMMARY_MAX_CHARS = 2500

// No temperature/top_p/top_k and no prefill (Haiku 5.5 refuses both).
export function summaryParams(prompt: string): Record<string, unknown> {
  return {
    model: SUMMARY_MODEL,
    max_tokens: SUMMARY_MAX_TOKENS,
    output_config: { effort: SUMMARY_EFFORT },
    messages: [{ role: 'user', content: prompt }],
  }
}

export function summaryText(msg: ApiMessage | null | undefined): string | null {
  return replyText(msg, SUMMARY_MAX_CHARS)
}

export type SummaryEntry = { match_key: string; data: unknown }
export type StrategicNotes = {
  strength?: string | null; weakness?: string | null; issues?: string | null
  compatibility?: string | null; notes?: string | null
} | null

const COMPAT_TEXT: Record<string, string> = {
  yes: 'would pick', maybe: 'maybe', no: 'would not pick',
}

// `stats`: every count and average, computed in code from the same entries
// (_shared/matchFormStats.ts computeSummaryStats). The model is told to quote
// numbers only from its input and never to count or calculate (owner,
// 2026-11-24, after a summary said "one High climb" when there were two).
export function buildSummaryPrompt(targetTeam: number, entries: SummaryEntry[], statPayload: unknown, strategic: StrategicNotes, stats: string[] = []): string {
  const statsText = statPayload
    ? `Statbotics EPA data: ${JSON.stringify(statPayload).substring(0, 800)}`
    : 'No Statbotics data available.'

  const strategicParts = strategic
    ? [
        strategic.strength      ? `Strength: ${strategic.strength}` : null,
        strategic.weakness      ? `Weakness: ${strategic.weakness}` : null,
        strategic.issues        ? `Issues observed: ${strategic.issues}` : null,
        strategic.compatibility ? `Compatibility: ${COMPAT_TEXT[strategic.compatibility] ?? strategic.compatibility}` : null,
        strategic.notes         ? `Notes: ${strategic.notes}` : null,
      ].filter(Boolean)
    : []

  const strategicText = strategicParts.length > 0
    ? `\nOur scouts' strategic assessment of this team (written by hand, not derived from the match data above — treat it as a human judgement that may add context the numbers miss, and say so if it contradicts them):\n${strategicParts.join('\n')}\n`
    : ''

  const entriesSummary = entries.map((e) =>
    `Match ${e.match_key}: ${JSON.stringify(e.data)}`
  ).join('\n')

  const statsBlock = stats.length
    ? `\nComputed statistics for these matches (exact, computed in code from the entries above; use these instead of counting yourself):\n${stats.map((l) => `- ${l}`).join('\n')}\n`
    : ''

  return `You are an FRC scouting assistant. The mentor viewing this already sees the average auto, teleop and total scores, so don't list those. Write a concise read (3-5 sentences) covering:
1. Consistency and any trend across matches (improving, declining, erratic)
2. Notable patterns, issues, or concerns the raw averages wouldn't surface on their own
3. Overall alliance selection recommendation (first pick / second pick / situational / avoid) and why

Numbers: never count, add, average or otherwise calculate anything yourself. Any number you mention (a count, an average, a rating, a match) must appear exactly as written in the input below, preferably in the computed statistics. Back each point about consistency or a pattern with the computed count it rests on, for example "a High climb in 2 of 4 matches". Describe a number only as it is given: don't add claims about it (such as calling it the lowest or highest possible). If a number you want is not in the input, describe the pattern without a number.

Team ${targetTeam} scouting data (${entries.length} match${entries.length !== 1 ? 'es' : ''}):
${entriesSummary}
${statsBlock}
${statsText}
${strategicText}
Write only the read, no headers and no bullet points.`
}
