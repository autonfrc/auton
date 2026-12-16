import { MONO_DATA } from '../../lib/fonts'
import React from 'react'
import { Platform, Text, View, ViewStyle } from 'react-native'
import { theme } from '../../lib/theme'
import type { StatusChipStatus as ProjectStatus } from './StatusChip'
import { cv } from '../../lib/cv'

// ── Two-tier progress bar system (Phase 1 design token pass, 2026-09-09) ─────
// Was three independent renderers, all flat height-4 (or -3) bars with a
// fixed --ok fill regardless of status: projects.tsx's dead (unused)
// ProgressBar, projects.tsx's CompactProjectRow inline bar, and
// sub-team/[id].tsx's local ProjectProgressBar. One component now, with two
// deliberately different looks — a per-project bar (thin, always white, no
// label) is a different UI object from the team-wide summary bar (thicker,
// Auton blue fill, a headline percentage) even though both show "how much
// is done."
const IS_WEB = Platform.OS === 'web'

// Auton blue (--live) — the app's one deliberate saturated accent (CLAUDE.md's
// binding color rule). Supersedes the solid-white fill this used to render.
function teamFillStyle(): ViewStyle {
  return { backgroundColor: cv('var(--live)', '#58A6FF') as any }
}

export function ProjectProgressBar({ percent, variant, status, showLabel = true }: {
  percent: number
  variant: 'project' | 'team'
  /** No longer drives the bar's own fill color (that's always white now —
   *  see the render below) — kept for API compatibility since every call
   *  site already passes it alongside its own ProjectStatusChip, which is
   *  the thing that still carries the status color. Unused for variant
   *  "team". */
  status?: ProjectStatus
  /** variant="team" only. Set false to render just the bar — the "Season
   *  Progress" strip (Phase 3, item 8) shows its own label+percentage row
   *  above the bar instead of this component's built-in headline number, so
   *  it opts out to avoid showing the percentage twice. Defaults true,
   *  unchanged for every other existing caller. */
  showLabel?: boolean
}) {
  const pct = Math.max(0, Math.min(100, Math.round(percent)))

  if (variant === 'team') {
    return (
      <View style={{ gap: showLabel ? 6 : 0 }}>
        {/* Percentage ABOVE the bar, not inside/beside it — this is the
            team-wide headline number, not a per-project detail. */}
        {showLabel && (
          <Text style={{
            fontFamily: MONO_DATA, fontSize: 20, fontWeight: '700',
            color: cv('var(--fg)', '#E3E5E6') as any, textAlign: 'left',
          }}>
            {`${pct}%`}
          </Text>
        )}
        <View style={{
          height: 8, borderRadius: theme.radius.full, overflow: 'hidden',
          backgroundColor: 'rgba(255,255,255,0.10)',
        }}>
          {pct > 0 && (
            <View style={[{ width: `${pct}%`, height: '100%' }, teamFillStyle()]} />
          )}
        </View>
      </View>
    )
  }

  // Always white now — status is still shown, just via the caller's own
  // ProjectStatusChip next to this bar, not by tinting the bar itself.
  return (
    <View style={{
      height: 4, borderRadius: theme.radius.full, overflow: 'hidden',
      backgroundColor: 'rgba(255,255,255,0.08)',
    }}>
      {pct > 0 && (
        <View style={{ width: `${pct}%`, height: '100%', backgroundColor: '#FFFFFF' }} />
      )}
    </View>
  )
}
