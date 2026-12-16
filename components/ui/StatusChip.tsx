import { MONO_LABEL, TAG_TEXT } from '../../lib/fonts'
import React from 'react'
import { Platform, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

// ── Unified status chip (Projects tab rebuild, item 5) ──────────────────────
// Replaces ProjectStatusChip. Color is keyed by URGENCY, not by category —
// every status across project/task/part-request vocabularies collapses onto
// one of four colors: --ok (done), --live (active), --warn (blocked/waiting),
// --muted (not started yet). Only project statuses are wired to a call site
// today (project/[id].tsx, projects.tsx, sub-team/[id].tsx) — task and
// part-request chips are intentionally left on their own components for a
// later refactor, but the full vocabulary is defined here now so that
// refactor is a call-site swap, not a second color-mapping exercise.
const IS_WEB = Platform.OS === 'web'

type Urgency = 'ok' | 'live' | 'warn' | 'muted' | 'steel'

const URGENCY_COLOR: Record<Urgency, { varName: string; hex: string; bg: string }> = {
  ok:    { varName: 'var(--ok)',    hex: '#2ECC88', bg: 'rgba(46,204,136,0.10)' },
  live:  { varName: 'var(--live)',  hex: '#58A6FF', bg: 'rgba(88,166,255,0.10)' },
  // G1: in progress is the original --steel, not the live blue.
  steel: { varName: 'var(--steel)', hex: '#5B9BD5', bg: 'rgba(91,155,213,0.10)' },
  warn:  { varName: 'var(--warn)',  hex: '#E8920A', bg: 'rgba(232,146,10,0.10)' },
  muted: { varName: 'var(--muted)', hex: '#83878B', bg: 'rgba(131,135,139,0.10)' },
}

const STATUS_META: Record<string, { label: string; urgency: Urgency }> = {
  complete:    { label: 'COMPLETE',    urgency: 'ok' },
  ordered:     { label: 'ORDERED',     urgency: 'ok' },
  in_progress: { label: 'IN PROGRESS', urgency: 'steel' },
  pending:     { label: 'PENDING',     urgency: 'warn' },
  overdue:     { label: 'OVERDUE',     urgency: 'warn' },
  not_needed:  { label: 'NOT NEEDED',  urgency: 'warn' },
  on_hold:     { label: 'ON HOLD',     urgency: 'warn' },
  planning:    { label: 'PLANNING',    urgency: 'muted' },
  not_started: { label: 'NOT STARTED', urgency: 'muted' },
}

export type StatusChipStatus = keyof typeof STATUS_META

export function StatusChip({ status, size = 'sm' }: {
  status: StatusChipStatus
  size?: 'sm' | 'lg'
}) {
  const meta = STATUS_META[status]
  const urgency = URGENCY_COLOR[meta.urgency]
  const color = cv(urgency.varName, urgency.hex)
  const big = size === 'lg'
  return (
    <View style={{
      paddingVertical: big ? 6 : 3, paddingHorizontal: big ? 12 : 7,
      borderWidth: 1.5, borderRadius: theme.radius.tag, flexShrink: 0,
      borderColor: color as any,
      backgroundColor: urgency.bg,
    }}>
      <Text style={{
        ...TAG_TEXT, color: color as any,
      }}>
        {meta.label}
      </Text>
    </View>
  )
}
