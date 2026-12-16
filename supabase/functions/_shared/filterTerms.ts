// The keyword filter's word and phrase lists. AUTON's own lists are not
// published (that would make them easy to get around). Add your own here; the
// shapes are documented in contentFilter.ts. Empty lists block and flag nothing.
export type SafetyPhrase = { category: 'harassment' | 'self_harm'; phrase: string; notAfter?: string[]; notBefore?: string[] }

export const PROFANITY: string[] = []
export const SLURS: string[] = []
export const BLOCKED_WORDS: string[] = []
export const ACCIDENT_AFTER: string[] = []
export const ACCIDENT_BEFORE: string[] = []
export const NEGATED: string[] = []
export const SAFETY_PHRASES: SafetyPhrase[] = []
export const SUICIDE_WORDS: string[] = []
export const FIRST_PERSON: string[] = []
export const SUICIDE_NOT_BEFORE: string[] = []
export const FIRST_PERSON_WINDOW = 4
