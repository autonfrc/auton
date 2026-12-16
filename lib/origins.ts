// The two public origins, and the pages that live on each.
//
// Since the domain swap (2026-10-13): the APP is served from app.autonfrc.com;
// the landing site, and the legal and info pages, from autonfrc.com. Every
// link the app builds for a person to open later (invite links, the password
// reset redirect) uses APP_ORIGIN. Every link to a legal page uses LEGAL_URL.
// Never hardcode either domain anywhere else in the client. The Edge Functions
// have their own copy in supabase/functions/_shared/origins.ts.
export const APP_ORIGIN = 'https://app.autonfrc.com'
export const SITE_ORIGIN = 'https://autonfrc.com'

export const SUPPORT_EMAIL = 'support@autonfrc.com'

export const LEGAL_URL = {
  privacy: `${SITE_ORIGIN}/privacy`,
  terms: `${SITE_ORIGIN}/terms`,
  safety: `${SITE_ORIGIN}/safety`,
  guidelines: `${SITE_ORIGIN}/guidelines`,
} as const

/** The public source code (AGPL). A stable address on the landing site that
 *  redirects to the public repository (landing/vercel.json), so the repository
 *  can move without an app release. The "Built on AUTON · open source" line in
 *  Settings and the landing footer links here (license section 7(b)). */
export const SOURCE_URL = `${SITE_ORIGIN}/source`
