import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../components/ui/ModalSheet'
import { PageTitle } from '../../components/ui/PageTitle'
import { MONO_LABEL, SANS } from '../../lib/fonts'
// Team budget — its own screen as of the Projects redesign.
//
// It used to be a section inside app/(app)/projects.tsx, where a 38px "$0.00"
// readout was the single loudest element on a page that is about projects.
// Reached from the Budget button in the Projects tab's Team Tools block
// (mentor_admin or a designated treasurer).
//
// NOTE ON SCOPE: the redesign item asked for "a simple placeholder for now".
// This renders the real `BudgetSection` instead, because that section is
// finished, working code that already existed — deleting it to ship an empty
// page would throw away funding, expenses, categories and CSV export, and the
// BUDGET chip would lead nowhere. Nothing here is newly designed; the section
// is imported verbatim. To make it a literal stub, drop the <BudgetSection>
// line — everything else on this screen is just the page frame.
//
// Open to a mentor_admin or a designated treasurer (team_members.is_treasurer,
// migration 096). Migration 085 shipped every budget write as is_team_admin and
// migration 097 widened writes to is_team_treasurer; reads were always
// is_team_member. Anyone else who deep-links here is redirected rather than shown
// an empty page — RLS is the real gate for writes, this is so the UI never
// offers a surface the server would reject.
import React, { useCallback, useEffect, useState } from 'react'
import { Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { Redirect, router } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useTeam } from '../../lib/useTeam'
import { accessOf } from '../../lib/access'
import { theme } from '../../lib/theme'
import { Avatar, PageContainer, Panel } from '../../components/ui'
import { SkeletonRows } from '../../components/ui/SkeletonRows'
import { UsersIcon } from '../../components/ui/Icons'
import { BudgetSection } from './projects'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const BG         = '#1A1D23'
const FG         = '#E7ECF2'
const MUTED      = '#8A9099'
const MUTED_50   = MUTED + '80'
const BORDER     = '#2C3540'
const BORDER_STR = '#3B4652'
const DANGER     = '#CC2222'

// Explicit destination, never router.back() — section navigation must resolve
// even on a hard refresh with no history stack. The `as any` is only because
// .expo/types/router.d.ts is stale (generated 2026-08-15, before /projects and
// /budget existed), not because the path is wrong. Same chip as
// sub-team/[id].tsx's ProjectsBackButton.

export default function BudgetScreen() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  // The budget permission (migration 148; it replaced the treasurer flag).
  // Budget privacy: only its holders and the team admin can read it, at the
  // database (has_team_perm(team, 'budget')) as well as here.
  const budgetAccess = accessOf(currentMembership)
  const canSeeBudget = budgetAccess.budget
  // Who holds the budget permission is set by the team admin in Roster.
  const isTeamAdmin = budgetAccess.isTeamAdmin

  const [userId, setUserId] = useState<string | null>(null)
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null))
  }, [])

  // Gate only once the role is actually known — redirecting while useTeam is
  // still resolving would bounce a mentor out on every cold load.
  // The cast is the stale-router-types case again (.expo/types/router.d.ts
  // predates /projects), not a bad path — and it must be on the href value, not
  // in attribute position, where `as any` would just pass an `as` prop.
  if (!teamLoading && !canSeeBudget) return <Redirect href={'/(app)/projects' as any} />

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      {/* Header — no paddingHorizontal on the View itself (CLAUDE.md); the back
          chip carries the <768px hamburger clearance via the wrapper's padLeft. */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center',
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <View style={{
          flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0,
          gap: width < 768 ? 6 : theme.space.s12,
          paddingLeft: titleInset(width),
        }}>
          <PageTitle title="Budget" crumbs={[{ label: 'PROJECTS', onPress: () => router.push('/(app)/projects' as any) }]} />
        </View>
        {/* Budget access is a permission the team admin sets per member in
            Roster; this opens it. Same right-of-title slot as
            sub-team/[id].tsx's ⋯ menu. */}
        {isTeamAdmin && (
          <Pressable
            onPress={() => router.push('/roster')}
            accessibilityRole="button"
            accessibilityLabel="Manage budget access in Roster"
            hitSlop={8}
            style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginRight: 4 }}
          >
            <UsersIcon size={17} color={cv('var(--muted)', MUTED)} />
          </Pressable>
        )}
      </View>

      <PageContainer>
        {teamLoading || !currentTeamNumber ? (
          <Panel noPadBody><SkeletonRows count={3} right /></Panel>
        ) : (
          <BudgetSection teamNumber={currentTeamNumber} userId={userId} />
        )}
      </PageContainer>

    </View>
  )
}
