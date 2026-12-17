import React, { useCallback, useEffect, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { theme } from '../../lib/theme'
import { SANS, MONO_DATA, TAG_TEXT, BUTTON_TEXT, CAPS_LABEL } from '../../lib/fonts'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { usePageState } from '../../lib/pageState'
import { setupSteps, requiredProgress, type SetupCounts, type SetupStep, type StepState } from '../../lib/setupChecklist'
import { Panel, PANEL_TITLE } from './Panel'
import { ModalSheet } from './ModalSheet'
import { ModalBtn } from './ModalBtn'
import { kv } from '../../lib/kv'
import { cv } from '../../lib/cv'

// "Set up your team" on the team admin's Home (owner, 2026-11-24; mock
// approved the same day). Five steps, each ticked off from real counts the
// team admin can already read (RLS), each linking to where it is done. Shown
// only to the team admin, never once all five are done, and Minimize is
// remembered in this browser; Dismiss hides it for the whole team (migration 180).

const IS_WEB = Platform.OS === 'web'
const FG = cv('var(--fg)', theme.colors.textHi) as any
const MUTED = cv('var(--muted)', theme.colors.textMid) as any
const BORDER = cv('var(--border)', theme.colors.border) as any
const LIVE = cv('var(--live)', theme.colors.info) as any
const EDGE_STR = cv('var(--border-str)', theme.colors.borderHighlight) as any
const SUNK = cv('var(--panel-sunk)', '#111315') as any

const minKey = (userId: string, team: number) => `autonSetupMin:${userId}:${team}`

/** The team's dismissal and both of the team admin's switches (migration 180). */
export async function setSetupDismissed(team: number, dismissed: boolean): Promise<string> {
  const { error } = await supabase.rpc('set_setup_checklist_dismissed', { p_team: team, p_dismissed: dismissed })
  return error ? 'Could not save that. Try again.' : ''
}

/** Settings > Team: whether the team admin dismissed it, and the switch to show it again. */
export function useSetupDismissed(team: number | null, isTeamAdmin: boolean) {
  const [dismissed, setDismissed] = useState<boolean | null>(null)
  const load = useCallback(async () => {
    if (!team || !isTeamAdmin) { setDismissed(null); return }
    const { data, error } = await supabase.from('team_setup_state').select('checklist_dismissed_at').eq('team_number', team).maybeSingle()
    setDismissed(error ? null : !!(data as { checklist_dismissed_at: string | null } | null)?.checklist_dismissed_at)
  }, [team, isTeamAdmin])
  useFocusEffect(useCallback(() => { load() }, [load]))
  const show = useCallback(async (): Promise<string> => {
    if (!team) return ''
    const err = await setSetupDismissed(team, false)
    if (!err) setDismissed(false)
    return err
  }, [team])
  return { dismissed, show }
}

/** The checklist for the team admin's Home, or null while loading, when not the
 *  team admin, dismissed for the team, or all five done. */
export function useSetupChecklist(team: number | null, userId: string | null, isTeamAdmin: boolean) {
  const [counts, setCounts] = usePageState<SetupCounts | null>('home:setup', null)
  const [dismissed, setDismissed] = usePageState<boolean | null>('home:setupDismissed', null)
  const [minimized, setMin] = useState(false)

  // Minimized lives on this device only (owner, 2026-11-24). Read after mount:
  // the static HTML has no storage.
  useEffect(() => {
    if (!team || !userId) return
    setMin(kv.get(minKey(userId, team)) === '1')
  }, [team, userId])
  const setMinimized = useCallback((on: boolean) => {
    setMin(on)
    if (team && userId) { if (on) kv.set(minKey(userId, team), '1'); else kv.remove(minKey(userId, team)) }
  }, [team, userId])

  const load = useCallback(async () => {
    if (!team || !isTeamAdmin) return
    const [m, sc, so, mt, st] = await Promise.all([
      supabase.from('team_members').select('role, is_backup_admin').eq('team_number', team),
      supabase.from('safety_contacts').select('user_id', { count: 'exact', head: true }).eq('team_number', team),
      supabase.from('safety_outside_contacts').select('id', { count: 'exact', head: true }).eq('team_number', team),
      supabase.from('meetings').select('id', { count: 'exact', head: true }).eq('team_number', team).eq('kind', 'meeting'),
      supabase.from('team_setup_state').select('checklist_dismissed_at').eq('team_number', team).maybeSingle(),
    ])
    // A failed read of the dismissal never hides the card by guessing.
    setDismissed(st.error ? false : !!(st.data as { checklist_dismissed_at: string | null } | null)?.checklist_dismissed_at)
    if (m.error || sc.error || so.error || mt.error) return  // keep whatever was shown; never guess
    const rows = (m.data ?? []) as { role: string; is_backup_admin: boolean | null }[]
    setCounts({
      mentors: rows.filter((r) => r.role === 'mentor').length,
      pendingMentors: rows.filter((r) => r.role === 'pending_mentor').length,
      students: rows.filter((r) => r.role === 'student').length,
      safetyContacts: (sc.count ?? 0) + (so.count ?? 0),
      backupAdmin: rows.some((r) => !!r.is_backup_admin),
      meetings: mt.count ?? 0,
    })
  }, [team, isTeamAdmin])
  useFocusEffect(useCallback(() => { load() }, [load]))

  const dismiss = useCallback(async (): Promise<string> => {
    if (!team) return ''
    const err = await setSetupDismissed(team, true)
    if (!err) setDismissed(true)
    return err
  }, [team])

  if (!isTeamAdmin || !counts || dismissed !== false) return null
  const steps = setupSteps(counts)
  const { done, total } = requiredProgress(steps)
  if (done === total) return null
  return { steps, minimized, setMinimized, dismiss }
}

type Mk = 'done' | 'current' | 'up'
/** Current is the first required step not done (owner, 2026-12-02); the rest not done are upcoming. */
function marksOf(steps: SetupStep[]): Mk[] {
  const cur = steps.findIndex((x) => x.state !== 'done' && !x.optional)
  return steps.map((x, i) => (x.state === 'done' ? 'done' : i === cur ? 'current' : 'up'))
}

function Mark({ mk, n }: { mk: Mk; n: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 }}>
      <View style={{
        width: 10, height: 10,
        ...(mk === 'done' ? { backgroundColor: MUTED } : mk === 'current' ? { backgroundColor: LIVE, ...(IS_WEB ? ({ boxShadow: '0 0 8px rgba(88,166,255,0.55)' } as object) : null) } : { borderWidth: 1, borderColor: EDGE_STR }),
      }} />
      <Text style={{ fontFamily: MONO_DATA, fontSize: 12, fontWeight: '600', letterSpacing: 0.5, color: mk === 'current' ? FG : MUTED }}>{String(n).padStart(2, '0')}</Text>
    </View>
  )
}

// iOS WebKit placed the digit high in its circle (owner, 2026-11-24): with a
// "normal" line height the box includes the font's own ascent and descent,
// which WebKit and Blink read differently. Trimming the box to the digit
// (cap height to baseline) and matching the line height makes flexbox centre
// the ink itself, in every engine; where text-box is unsupported, line-height
// equal to the font size keeps the old position.
const DIGIT_CENTER = IS_WEB
  ? ({ lineHeight: 11, textAlign: 'center', textBox: 'trim-both cap alphabetic' } as any)
  : ({ lineHeight: 13, textAlign: 'center', includeFontPadding: false, textAlignVertical: 'center' } as any)

function Status({ step, mk }: { step: SetupStep; mk: Mk }) {
  return (
    <Text style={{ ...CAPS_LABEL, color: mk === 'current' ? FG : MUTED }}>
      {mk === 'current' && <Text style={{ color: LIVE }}>NEXT · </Text>}
      {step.status}
    </Text>
  )
}

function Chip({ label, onPress, compact, testID, a11y }: { label: string; onPress: () => void; compact?: boolean; testID?: string; a11y?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={a11y} testID={testID}
      style={({ hovered, pressed }: any) => ({
        height: compact ? 26 : 30, minWidth: compact ? 30 : undefined, alignSelf: 'flex-start', justifyContent: 'center', alignItems: 'center',
        paddingHorizontal: compact ? 8 : 10, borderWidth: 1, borderColor: BUTTON_EDGE, borderRadius: theme.radius.control,
        backgroundColor: BUTTON_FILL, opacity: pressed ? 0.85 : hovered ? 0.92 : 1,
      })}>
      <Text style={{ ...BUTTON_TEXT, fontSize: compact ? 11 : 12, color: FG }} numberOfLines={1}>{label}</Text>
    </Pressable>
  )
}

/** One segment per required step, with the same marks as the steps (owner, 2026-12-02; optional left out 2026-12-16). */
function Progress({ steps, style }: { steps: SetupStep[]; style?: object }) {
  const marks = marksOf(steps).filter((_, i) => !steps[i].optional)
  return (
    <View style={[{ flexDirection: 'row', gap: 4 }, style]}>
      {marks.map((mk, i) => (
        <View key={i} style={{ flex: 1, height: 6, borderWidth: 1, borderColor: mk === 'done' ? MUTED : mk === 'current' ? LIVE : EDGE_STR, backgroundColor: mk === 'done' ? MUTED : mk === 'current' ? LIVE : 'transparent' }} />
      ))}
    </View>
  )
}

function DismissDialog({ open, onClose, onConfirm }: { open: boolean; onClose: () => void; onConfirm: () => Promise<string> }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { if (!open) setErr('') }, [open])
  return (
    <ModalSheet visible={open} onClose={onClose} title="Hide the setup checklist" error={err || undefined} busy={busy}
      footer={<>
        <ModalBtn label="CANCEL" variant="secondary" onPress={onClose} disabled={busy} />
        <ModalBtn label="HIDE FOR GOOD" variant="destructive" loading={busy}
          onPress={async () => { setBusy(true); const e = await onConfirm(); setBusy(false); if (e) setErr(e); else onClose() }} />
      </>}>
      <Text style={{ fontFamily: SANS, fontSize: 15, lineHeight: 22, color: FG }}>
        Hide this for good? You can bring it back in Settings › Team.
      </Text>
    </ModalSheet>
  )
}

export function SetupChecklist({ steps, grid, minimized, setMinimized, dismiss }: {
  steps: SetupStep[]; grid: boolean; minimized: boolean; setMinimized: (on: boolean) => void; dismiss: () => Promise<string>
}) {
  const { done, total } = requiredProgress(steps)
  const marks = marksOf(steps)
  const go = (route: string) => router.push(route as any)
  const [confirm, setConfirm] = useState(false)
  // A phone header has room for "2/4" only, so the title stays on one line.
  const progress = grid || minimized ? (
    <Text testID="setup-progress">
      <Text style={{ fontFamily: MONO_DATA, fontSize: 14, fontWeight: '600', color: FG }}>{done}</Text>
      <Text style={{ ...TAG_TEXT, color: MUTED }}>{`  OF ${total} DONE`}</Text>
    </Text>
  ) : (
    <Text testID="setup-progress" style={{ fontFamily: MONO_DATA, fontSize: 14, fontWeight: '600', color: FG }}>
      {done}<Text style={{ color: MUTED, fontWeight: '400' }}>{`/${total}`}</Text>
    </Text>
  )
  // Minimized (this browser only): one slim bar with the progress and an expand control.
  if (minimized) {
    return (
      <View testID="setup-checklist-min">
        <Panel noPadBody>
          <Pressable onPress={() => setMinimized(false)} accessibilityRole="button" accessibilityLabel="Expand the setup checklist"
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: grid ? 20 : 16, paddingVertical: 10 }}>
            <Text style={{ ...PANEL_TITLE, flexShrink: 1 }} numberOfLines={1}>Set Up Your Team</Text>
            <Text style={{ ...TAG_TEXT, color: MUTED }}>·</Text>
            {progress}
            <View style={{ flex: 1 }} />
            <Chip compact label="+" a11y="Expand" onPress={() => setMinimized(false)} testID="setup-expand" />
          </Pressable>
        </Panel>
      </View>
    )
  }
  return (
    <View testID="setup-checklist">
      <DismissDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={dismiss} />
      <Panel
        label="Set Up Your Team"
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {progress}
            <Chip compact label="–" a11y="Minimize" onPress={() => setMinimized(true)} testID="setup-minimize" />
            <Chip compact label="DISMISS" a11y="Dismiss for the whole team" onPress={() => setConfirm(true)} testID="setup-dismiss" />
          </View>
        }
        bodyStyle={{ padding: grid ? 16 : 12 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: grid ? 16 : 12 }}>
          <Text style={{ flex: 1, fontFamily: SANS, fontSize: 14, lineHeight: 20, color: MUTED }}>
            Four steps to get your team ready, and one optional. Each one ticks itself off when it's done.
          </Text>
          {grid && <Progress steps={steps} style={{ width: 220 }} />}
        </View>
        {!grid && <Progress steps={steps} style={{ marginBottom: 12 }} />}

        {grid ? (
          // Tiles at least 190 wide and wrapping: all five on one row from about
          // 1280; at 1024 beside the sidebar, three then two (their buttons fit).
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {steps.map((s, i) => (
              <View key={s.key} testID={`setup-step-${s.key}`} style={{
                flexGrow: 1, flexBasis: 190, minWidth: 190, gap: 8, padding: 16, borderWidth: 1, borderRadius: theme.radius.control,
                borderColor: marks[i] === 'current' ? EDGE_STR : BORDER, backgroundColor: SUNK,
              }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <Mark mk={marks[i]} n={i + 1} />
                  <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: s.state === 'done' ? MUTED : FG, flexShrink: 1 }} numberOfLines={1}>{s.title}</Text>
                </View>
                {/* Status under the title: the same line in every tile (owner, 2026-12-02). */}
                <Status step={s} mk={marks[i]} />
                <Text style={{ flex: 1, fontFamily: SANS, fontSize: 13, lineHeight: 19, color: MUTED }}>{s.detail}</Text>
                <View style={{ height: 30, marginTop: 4 }}>
                  {!!s.action && <Chip label={`${s.action} ›`} onPress={() => go(s.route)} testID={`setup-go-${s.key}`} />}
                </View>
              </View>
            ))}
          </View>
        ) : (
          <View style={{ borderWidth: 1, borderColor: BORDER, borderRadius: theme.radius.control, overflow: 'hidden', backgroundColor: SUNK }}>
            {steps.map((s, i) => (
              <Pressable key={s.key} testID={`setup-step-${s.key}`} disabled={!s.action} onPress={() => go(s.route)}
                accessibilityRole={s.action ? 'button' : undefined} accessibilityLabel={`${s.title}: ${s.status}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderTopWidth: i ? 1 : 0, borderTopColor: BORDER }}>
                <Mark mk={marks[i]} n={i + 1} />
                <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                  <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: s.state === 'done' ? MUTED : FG }} numberOfLines={1}>{s.title}</Text>
                  <Status step={s} mk={marks[i]} />
                </View>
                {/* The whole row is the button; this is only its look (axe: no nested buttons). */}
                {!!s.action && (
                  <View aria-hidden style={{ width: 30, height: 26, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: BUTTON_EDGE, borderRadius: theme.radius.control, backgroundColor: BUTTON_FILL }}>
                    <Text style={{ ...BUTTON_TEXT, fontSize: 11, color: FG }}>›</Text>
                  </View>
                )}
              </Pressable>
            ))}
          </View>
        )}
      </Panel>
    </View>
  )
}
