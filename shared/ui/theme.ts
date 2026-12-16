import { Platform } from 'react-native'

// ── Color palette ─────────────────────────────────────────────────────────────
// Single theme: dark machined-metal charcoal. No light mode.

export type ColorPalette = {
  bg: string; surface: string; surfaceAlt: string; panelHi: string
  surfaceRaised: string
  border: string; chromeLine: string; panelLine: string
  borderHighlight: string
  textHi: string; textMid: string; textLow: string
  skeletonFill: string
  enabled: string; enabledDim: string; enabledText: string
  teamBg: string; panel: string; inputBg: string
  /** Between --panel-inset and --panel: a strip set into a panel (Home's meeting readout). */
  panelSunk: string
  panelFloat: string
  warnDim: string; dangerDim: string
  allianceRed: string; allianceBlue: string; allianceRedDim: string; allianceBlueDim: string
  warn: string; danger: string; info: string; ok: string; steel: string
  // Added 2026-09-09 (Phase 1 design token pass) — see darkColors below for
  // the "why separate from warn/ok/info" rationale.
  statusPlanning: string; statusProgress: string; statusComplete: string; statusHold: string
}

export const darkColors: ColorPalette = {
  // Synced (2026-09-02, explicit instruction) to match app/+html.tsx's
  // :root exactly, for every field named in that instruction — those :root
  // values are themselves the verified-exact sRGB render of commit
  // 505d859's oklch @supports block from 2026-08-10 (see that file's own
  // :root comment for the full history: 2026-08-05 locked -> 2026-09-01
  // steel/industrial restore -> 2026-09-02 cool-grey pass -> this).
  // enabled, enabledDim, enabledText and skeletonFill were not named in
  // this instruction and are unchanged. textLow was updated separately on
  // 2026-09-02 — see its own comment below.
  bg:             '#0C0D0F',
  surface:        '#181A1C',
  surfaceAlt:     '#1E2123',
  panelHi:        '#1E2123',
  surfaceRaised:  '#1E2123',
  border:         '#2C2E31',
  chromeLine:     '#44484C',
  panelLine:      '#2C2E31',
  borderHighlight:'#44484C',
  textHi:         '#E3E5E6',
  textMid:        '#9A9EA3',
  // Updated 2026-09-02 (explicit instruction to app/+html.tsx's --text-low;
  // synced here too, unprompted, since leaving it at the old #3C5268 would
  // have violated this file's own "matches :root byte-for-byte" contract
  // the moment --text-low changed). Was a navy #3C5268 (44-point blue-over-
  // red gap); #5A5E62 (8-point gap) is in line with the rest of the palette.
  textLow:        '#808488',
  // Skeleton placeholder fill — the ONLY color any loading-state bar may use.
  // Deliberately achromatic (R=G=B, zero chroma), unlike every other neutral
  // in this palette. Never hardcode a local hex duplicate for a skeleton
  // bar — reference this token (or the `--skeleton-fill` CSS var on web)
  // directly at the call site. 2026-09-27: #2E2E2E -> #4A4A4A -> #363636 ->
  // #2E2E2E -> #282828 -> #26282C (all explicit requests, same day).
  // **DELIBERATE, EXPLICIT EXCEPTION to the "zero-hue" binding rule below,
  // confirmed with the person who wrote that rule, on this date.** A truly
  // neutral #282828 read as warm-toned BY CONTRAST against this palette's
  // cool-blue-leaning panels — a real optical effect, not a code bug — so
  // this now carries the same small blue lean as the rest of the palette's
  // neutrals (compare --panel-raised #1E2123, --border #2C2E31: each is
  // roughly R, R+2..3 (G), R+5..6 (B)). Do not revert this to R=G=B without
  // asking first; that reintroduces the exact warm-by-contrast problem this
  // was raised to fix.
  skeletonFill:   '#26282C',
  enabled:        '#E7ECF2',
  enabledDim:     'rgba(88,166,255,0.10)',   // live-dim tint — #58A6FF at 10% (was navy #1E3A5F). Mirrors `info` below again as of the 2026-09-02 --live restore; briefly didn't while info was #3898B8 (2026-09-01 to 2026-09-02) — this field itself was never edited through any of that.
  enabledText:    '#1A1D23',
  teamBg:         '#0C0D0F',
  panel:          '#181A1C',
  inputBg:        '#08090B',
  panelSunk:      '#111315',
  panelFloat:     '#26292D',
  warnDim:        '#1F1500',
  dangerDim:      '#1F0808',
  allianceRed:     '#CC3333',
  allianceBlue:    '#2266CC',
  allianceRedDim:  '#1A0505',
  allianceBlueDim: '#050D1A',
  // Bolder/more saturated pass (2026-09-09, Phase 1 design token pass,
  // explicit instruction) — warn/danger/steel all moved brighter; info/live
  // untouched (already correct per the instruction). ok's own value is
  // superseded by the same pass below; both edits landed together.
  warn:   '#E8920A',
  danger: '#F0524E',
  // Restored to #58A6FF (2026-09-02, explicit instruction) — was #3898B8
  // since the 2026-09-01 steel/industrial restore. Must stay byte-for-byte
  // in sync with --live in app/+html.tsx. Unchanged by the 2026-09-09 pass
  // (explicitly "already correct").
  info:   '#58A6FF',
  // Completion/success green. Added 2026-08-21 for the project COMPLETE
  // status chip. Brightened 2026-09-09 (Phase 1 design token pass, explicit
  // instruction) from #3DBE85 to #2ECC88. Must stay byte-for-byte in sync
  // with --ok in app/+html.tsx.
  ok:     '#2ECC88',
  // Muted blue-steel for ACTIVE / in-progress states only — a task being
  // worked, a project mid-flight. Brightened 2026-09-09 (Phase 1 design
  // token pass, explicit instruction) from #4A7FA5 to #5B9BD5. NOT the "no
  // color set" neutral — that stays borderHighlight (#44484C), because an
  // uncolored sub-team must not read as in-progress.
  steel:  '#5B9BD5',
  // Status-specific semantic tokens (added 2026-09-09, Phase 1 design token
  // pass) — distinct from the generic accent tokens above so a
  // status-rendering component can key off status name directly rather than
  // re-deriving which accent token means what. statusProgress/
  // statusComplete/statusHold are intentionally identical to info/ok/warn
  // respectively (documented duplication, not drift) — PLANNING gets its own
  // distinct blue (statusPlanning) since it has no other accent token to
  // reuse. Must stay byte-for-byte in sync with --status-* in app/+html.tsx.
  statusPlanning: '#5B8DEF',
  statusProgress: '#58A6FF',
  statusComplete: '#2ECC88',
  statusHold:     '#E8920A',
}

// Role badge colors — fixed
export const roleColors: Record<string, string> = {
  team_admin:     '#2EBB7A',
  mentor:         '#2EBB7A',
  student:        '#6888A0',
  pending_mentor: '#CC8012',
}

// ── Sub-team color ramp (GanttChart fix session, item 4) ───────────────────────
// A stable fallback palette for sub-teams that have never had a color
// explicitly chosen (sub_teams.color is null) — previously those rendered on
// a single uniform neutral everywhere (the GANTT's --steel fallback, the
// "no color" swatch ring), which reads as one indistinguishable grey blob
// on a chart with several color-less sub-teams. A sub-team WITH an explicit
// color is untouched by this — getSubTeamColor only substitutes when null.
export const SUB_TEAM_COLOR_RAMP = [
  '#3B82F6', // vivid blue
  '#EF4444', // vivid red
  '#22C55E', // vivid green
  '#F59E0B', // vivid amber
  '#A855F7', // vivid purple
  '#06B6D4', // vivid cyan
  '#EC4899', // vivid pink
  '#EAB308', // vivid yellow
]

/** A sub-team's own stored color (sub_teams.color, set via the edit modal's
 *  swatch picker) if it has one — the ramp is a FALLBACK for sub-teams that
 *  have never had a color explicitly chosen, keyed by position in a
 *  caller-sorted list (sort by created_at or name first — see call sites —
 *  so a color-less sub-team always lands on the same ramp color regardless
 *  of what else exists on the team).
 *  Reverted (Projects tab rebuild, follow-up) from an intermediate design
 *  that ignored subTeam.color entirely and always returned the ramp value —
 *  that made the edit modal's own color picker a lie: picking red for a
 *  sub-team could still render as blue everywhere the sub-team's color
 *  actually displays (card rail/dot, GANTT bars, board lanes), since all
 *  four call sites route through this one function. The picker must win
 *  when a color is actually set; the ramp only fills the gap for null. */
export function getSubTeamColor(subTeam: { color?: string | null }, index: number): string {
  return subTeam.color || SUB_TEAM_COLOR_RAMP[index % SUB_TEAM_COLOR_RAMP.length]
}

// ── Typography ────────────────────────────────────────────────────────────────

// ── Type-scale policy ─────────────────────────────────────────────────────────
// Floor: nothing rendered below 11 px.
// Mono face: only at ≥ 12 px. Below 12 px → sansMedium, weight 500, letterSpacing ≤ 0.5.
// Tracking: at ≤ 12 px reduce letterSpacing to ≤ 0.5 — heavy tracking amplifies pixelation.
export const typeScale = {
  display:     { fontSize: Platform.select({ web: 34, default: 28 }) as number, fontWeight: '700' as const, lineHeight: Platform.select({ web: 44, default: 36 }) as number },
  title:       { fontSize: Platform.select({ web: 24, default: 20 }) as number, fontWeight: '600' as const, lineHeight: Platform.select({ web: 32, default: 26 }) as number },
  body:        { fontSize: Platform.select({ web: 16, default: 15 }) as number, fontWeight: '400' as const, lineHeight: Platform.select({ web: 24, default: 21 }) as number },
  bodyBold:    { fontSize: Platform.select({ web: 16, default: 15 }) as number, fontWeight: '600' as const, lineHeight: Platform.select({ web: 24, default: 21 }) as number },
  caption:     { fontSize: Platform.select({ web: 13, default: 12 }) as number, fontWeight: '400' as const, lineHeight: Platform.select({ web: 18, default: 17 }) as number },
  // label: 11 px floor, sans face, modest tracking. Deprecated mono+high-tracking pattern.
  label:       { fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5 },
  // labelSmall: explicit token for sub-12 UI labels — sans 500, floor size, minimal tracking.
  labelSmall:  { fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5 },
  // monoLabel: minimum mono token — 12 px, modest tracking. Never use mono below this size.
  monoLabel:   { fontSize: 12, fontWeight: '600' as const, letterSpacing: 0.5 },
  screenTitle: { fontSize: Platform.select({ web: 18, default: 16 }) as number, fontWeight: '700' as const, letterSpacing: 1.0 },
}

// ── Static theme ──────────────────────────────────────────────────────────────
// Photo lightboxes sit on a darker scrim than ordinary modals, so they
// share one named value instead of each screen choosing its own.
export const LIGHTBOX_OVERLAY = 'rgba(0,0,0,0.85)'

export const theme = {
  colors: darkColors,
  roleColors,
  type: typeScale,
  fonts: {
    // sans: Mona Sans Regular — body text, chip labels, nav labels, time strings
    sans: 'MonaSans_400Regular',
    // sansMedium: Mona Sans Medium — meeting/activity titles (500 weight)
    sansMedium: 'MonaSans_500Medium',
    // identity: Monaspace Neon Bold — display numerals, page titles, meeting/event names
    identity: 'MonaspaceNeon_700Bold',
    // mono: Monaspace Krypton — ALL tracked uppercase labels, timestamps, tags, codes
    mono: 'MonaspaceKrypton_400Regular',
    // monoBold: Monaspace Neon Bold — large metric numerals, score displays needing real weight
    monoBold: 'MonaspaceNeon_700Bold',
  },
  space: {
    s4: 4, s8: 8, s12: 12, s16: 16, s20: 20, s24: 24, s32: 32, s48: 48,
  },
  layout: {
    // Height shared by: sidebar wordmark section, screen page headers, and any
    // full-width header strip that must produce a continuous horizontal rule
    // with the sidebar divider. Change once here; BottomNav + screens pick it up.
    pageHeaderHeight: 72,
    // B1 (2026-11-03): the two button heights. Inline chips are 32 with a
    // 6px hit slop (44 to touch); header actions and modal buttons are 44.
    chipHeight: 32,
    buttonHeight: 44,
  },
  // The corner scale (owner, 2026-11-15). Every corner in the app is one of
  // these; nothing keeps a value of its own. Nested shapes take
  // inner = outer − gap, and when the gap is at least the outer radius (a box
  // in a panel with 16-20px padding) the next step down.
  //   panel   panels, cards, dialogs, menus, banners, the sidebar
  //   control buttons, text fields, tab chips, inner boxes and tiles
  //   tag     tags, badges, status and sub-team chips, chart marks
  //   cell    cells inside one box (the box is rounded, its cells are not)
  //   full    avatars, dots, LEDs, progress tracks
  // CSS mirrors these as --r-panel / --r-control / --r-tag (app/+html.tsx).
  radius: {
    cell:    0,
    tag:     2,
    control: 4,
    panel:   6,
    full:    9999,
    /** @deprecated Only the permanently disabled Board/Feed/Discover screens
     *  use these; lib/__tests__/radiusScale.test.ts keeps them out of the rest. */
    sm: 4, md: 6, lg: 8, pill: 999,
  },
  get inputBg() { return darkColors.inputBg },
}
