/**
 * Feature flags — flip here only.
 *
 * SOCIAL_ENABLED: Board and Feed are permanently cancelled and will not ship.
 * This flag exists only to keep the frozen routes from erroring — do not set to true.
 * Does NOT affect tables, RLS policies, or edge functions — those are always present.
 */
export const SOCIAL_ENABLED = false

/**
 * WINDOW_SCROLL (owner, 2026-11-14; on for everyone since 2026-11-15): app
 * pages scroll the browser window, with the page header and tab row pinned and
 * always visible (lib/windowScroll.ts). 'off' brings back the old inner
 * scrolling for everyone (a one-line change and a deploy). There is no
 * per-browser switch: the ?wscroll URL parameter was removed on 2026-11-15
 * (owner: one version of the app for everyone).
 */
export const WINDOW_SCROLL: 'off' | 'on' = 'on'

// Offline scouting (owner, 2026-11-25): nothing tells people scouting works
// offline until the phase 2 upload queue ships with it (migration 185). On:
// the Scout page's "Ready for offline" line, the offline sign-in notice,
// Waiting to Upload, SCAN CODES and the Competition nav dot.
export const OFFLINE_SCOUTING_VISIBLE = true
