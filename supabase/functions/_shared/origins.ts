// Public origins, shared by every function that puts a link in an email or an
// API response.
//
// Since the domain swap (2026-10-13) the APP is served from app.autonfrc.com
// and the landing site (with the legal pages) from autonfrc.com. Every link a
// person follows INTO the app (invite, claim review, unsubscribe, "View in
// Auton") uses APP_ORIGIN. Old links on autonfrc.com/<path> still work: the
// landing site redirects them to the same path on app.autonfrc.com.
//
// PUBLIC_APP_ORIGIN is an optional function secret that overrides the default
// (for a staging project). It is not set in production.
export const APP_ORIGIN = (Deno.env.get('PUBLIC_APP_ORIGIN') ?? 'https://app.autonfrc.com').replace(/\/+$/, '')
export const SITE_ORIGIN = 'https://autonfrc.com'
