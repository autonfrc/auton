import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'
import { usePageState } from './pageState'
import { readLocalScope, useIsoLayoutEffect } from './localScope'
import { readDCSync } from './dataCache'
import type { ChannelType } from './useChannels'

export type ChannelPermission = 'read_only' | 'messaging' | 'channel_lead'

export type ChannelMember = {
  user_id: string
  permission: ChannelPermission
  is_mentor: boolean  // an adult (team admin or mentor): implicit in every channel; cannot be removed
  is_auto: boolean    // role- or permission-based member (#mentors, the leadership channel); no explicit row, cannot be removed
  role: string        // team role — used by UI to decide which permission options to show
  display_name: string
  first_name: string | null
  last_name: string | null
  avatar_url: string | null
}

export type TeamRosterEntry = {
  user_id: string
  display_name: string
  first_name: string | null
  last_name: string | null
  avatar_url: string | null
  role: string
}

function profileOf(row: unknown): {
  display_name: string; first_name: string | null; last_name: string | null; avatar_url: string | null
} | null {
  return (row as { profiles?: unknown }).profiles as {
    display_name: string; first_name: string | null; last_name: string | null; avatar_url: string | null
  } | null
}

export function useChannelMembers(
  channelId: string | null,
  currentUserId: string | null,
  currentUserRole: string | null,
) {
  const [members, setMembers]       = useState<ChannelMember[]>([])
  const [nonMembers, setNonMembers] = useState<TeamRosterEntry[]>([])
  const [myPermission, setMyPermission] = useState<ChannelPermission | null>(null)
  // A channel's type decides which view the channel screen shows (the
  // announcements list or the message stream). It is remembered per channel
  // (page memory) and, on the first visit, taken from Chat's cached channel
  // list before the first paint, so Announcements opens on its remembered
  // list at once instead of the chat skeleton (owner's iPhone report,
  // 2026-12-15). The live query below still confirms it; the data itself
  // always comes from the RLS-protected queries.
  const [typeMap, setTypeMap] = usePageState<Record<string, ChannelType>>('chat:channelTypes', {})
  const channelType: ChannelType | null = channelId ? typeMap[channelId] ?? null : null
  const setChannelType = useCallback((id: string, t: ChannelType) => {
    setTypeMap((m) => (m[id] === t ? m : { ...m, [id]: t }))
  }, [setTypeMap])
  useIsoLayoutEffect(() => {
    if (!channelId || typeMap[channelId]) return
    const sc = readLocalScope()
    if (!sc) return
    const hit = readDCSync<{ id: string; channel_type: ChannelType }[]>(sc.userId, sc.teamNumber, 'channels')?.find((c) => c.id === channelId)
    if (hit?.channel_type) setChannelType(channelId, hit.channel_type)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId])
  const [loading, setLoading]       = useState(false)
  const [error, setError]           = useState<string | null>(null)

  // STALE-RESPONSE GUARD. load() makes up to six sequential round-trips, so
  // switching channels mid-flight leaves two chains racing and whichever
  // resolves LAST wins — the previous channel's members then overwrite the new
  // channel's, which is the "permissions panel shows the wrong members" bug.
  // Every setState below is gated on this id still being the newest request.
  // A ref, not state: bumping it must not itself trigger a render.
  const reqIdRef = useRef(0)

  const load = useCallback(async () => {
    if (!channelId) return
    const reqId = ++reqIdRef.current
    const fresh = () => reqIdRef.current === reqId
    setLoading(true)
    setError(null)

    // Step 0: resolve channel's team_number and type.
    // We never rely on the caller's currentTeamNumber — a user on multiple
    // teams might have a different selected team than the channel's team.
    const { data: channelRow, error: e0 } = await supabase
      .from('channels')
      .select('team_number, channel_type')
      .eq('id', channelId)
      .single()
    if (e0 || !channelRow) {
      if (!fresh()) return
      setError(e0?.message ?? 'Channel not found')
      setLoading(false)
      return
    }
    if (!fresh()) return
    const teamNumber: number = channelRow.team_number
    const cType = channelRow.channel_type as ChannelType
    setChannelType(channelId, cType)

    // Step 1: explicit members — only for team/standard channels.
    // #mentors and #leads channels have no channel_members rows (pure role-based).
    // channel_members has two FKs to profiles (user_id and added_by) so we pin
    // with !user_id to avoid the PostgREST ambiguous-join error.
    let explicitList: ChannelMember[] = []
    if (cType === 'team' || cType === 'standard') {
      const { data: explicit, error: e1 } = await supabase
        .from('channel_members')
        .select('user_id, permission, profiles!user_id(display_name, first_name, last_name, avatar_url)')
        .eq('channel_id', channelId)
      if (e1) { if (!fresh()) return; setError(e1.message); setLoading(false); return }

      explicitList = (explicit ?? []).map(row => {
        const p = profileOf(row)
        return {
          user_id:      (row as { user_id: string }).user_id,
          permission:   (row as { permission: ChannelPermission }).permission,
          is_mentor:    false,
          is_auto:      false,
          role:         '',  // filled in from team_members query below
          display_name: p?.display_name ?? '',
          first_name:   p?.first_name ?? null,
          last_name:    p?.last_name ?? null,
          avatar_url:   p?.avatar_url ?? null,
        }
      })
    }

    // Step 2: adults (team admin and mentors) — implicit in all channel types
    // (is_channel_member, migration 148)
    const { data: mentors, error: e2 } = await supabase
      .from('team_members')
      .select('user_id, role, profiles!user_id(display_name, first_name, last_name, avatar_url)')
      .eq('team_number', teamNumber)
      .in('role', ['team_admin', 'mentor'])
    if (e2) { if (!fresh()) return; setError(e2.message); setLoading(false); return }

    const mentorIds = new Set((mentors ?? []).map(m => m.user_id))

    const mentorList: ChannelMember[] = (mentors ?? []).map(row => {
      const p = profileOf(row)
      return {
        user_id:      (row as { user_id: string }).user_id,
        permission:   'channel_lead' as ChannelPermission,
        is_mentor:    true,
        is_auto:      true,
        role:         (row as { role: string }).role,
        display_name: p?.display_name ?? '',
        first_name:   p?.first_name ?? null,
        last_name:    p?.last_name ?? null,
        avatar_url:   p?.avatar_url ?? null,
      }
    })

    // Step 3: the leads channel (type 'leads') also includes every student
    // lead (the is_student_lead label; migration 170), with or without a
    // permission flag. Computed, no explicit rows.
    let leadsList: ChannelMember[] = []
    if (cType === 'leads') {
      const { data: leadsData, error: e3 } = await supabase
        .from('team_members')
        .select('user_id, profiles!user_id(display_name, first_name, last_name, avatar_url)')
        .eq('team_number', teamNumber)
        .eq('role', 'student')
        .eq('is_student_lead', true)
      if (e3) { if (!fresh()) return; setError(e3.message); setLoading(false); return }

      leadsList = (leadsData ?? []).map(row => {
        const p = profileOf(row)
        return {
          user_id:      (row as { user_id: string }).user_id,
          permission:   'messaging' as ChannelPermission,
          is_mentor:    false,
          is_auto:      true,  // permission-based, no explicit row
          role:         'student',
          display_name: p?.display_name ?? '',
          first_name:   p?.first_name ?? null,
          last_name:    p?.last_name ?? null,
          avatar_url:   p?.avatar_url ?? null,
        }
      })
    }

    // Step 4: backfill role onto explicit members by querying team_members
    // (needed so the UI knows whether to offer admin permission option)
    if (explicitList.length > 0) {
      const explicitUserIds = explicitList.map(m => m.user_id)
      const { data: tmRows } = await supabase
        .from('team_members')
        .select('user_id, role')
        .eq('team_number', teamNumber)
        .in('user_id', explicitUserIds)
      const roleMap = new Map((tmRows ?? []).map(r => [(r as { user_id: string; role: string }).user_id, (r as { user_id: string; role: string }).role]))
      explicitList = explicitList.map(m => ({ ...m, role: roleMap.get(m.user_id) ?? 'student' }))
    }

    // Combined member list: mentors first (implicit), then auto leads (for #leads),
    // then explicit members (standard/team channels)
    if (!fresh()) return
    setMembers([...mentorList, ...leadsList, ...explicitList])

    // My permission level. Adults can always send; managing a channel's members
    // comes from manage_roster (checked by the channel screen), not from here.
    const iAmAdult = currentUserRole === 'team_admin' || currentUserRole === 'mentor'
    if (iAmAdult) {
      setMyPermission('messaging')
    } else if (cType === 'leads' && !!currentUserId && leadsList.some(m => m.user_id === currentUserId)) {
      setMyPermission('messaging')
    } else if (currentUserId && (cType === 'team' || cType === 'standard')) {
      const myRow = explicitList.find(m => m.user_id === currentUserId)
      setMyPermission(myRow?.permission ?? null)
    } else {
      setMyPermission(null)
    }

    // Step 5: non-members — only meaningful for standard/team channels
    if (cType === 'team' || cType === 'standard') {
      const { data: allTeam, error: e5 } = await supabase
        .from('team_members')
        .select('user_id, role, profiles!user_id(display_name, first_name, last_name, avatar_url)')
        .eq('team_number', teamNumber)
        .not('role', 'in', '(team_admin,mentor,pending_mentor)')
      if (e5) { if (!fresh()) return; setError(e5.message); setLoading(false); return }

      // Step 5 awaited again, so re-check: a channel switch during THIS query
      // would otherwise leave the new channel showing the old one's
      // add-member candidates even though its member list was guarded above.
      if (!fresh()) return
      const explicitIds = new Set(explicitList.map(m => m.user_id))
      setNonMembers(
        (allTeam ?? [])
          .filter(m => !explicitIds.has((m as { user_id: string }).user_id) && !mentorIds.has((m as { user_id: string }).user_id))
          .map(row => {
            const p = profileOf(row)
            return {
              user_id:      (row as { user_id: string }).user_id,
              display_name: p?.display_name ?? '',
              first_name:   p?.first_name ?? null,
              last_name:    p?.last_name ?? null,
              avatar_url:   p?.avatar_url ?? null,
              role:         (row as { role: string }).role,
            }
          })
      )
    } else {
      if (!fresh()) return
      setNonMembers([])
    }

    if (!fresh()) return
    setLoading(false)
  }, [channelId, currentUserId, currentUserRole])

  useEffect(() => { load() }, [load])

  async function addMembers(userIds: string[]): Promise<void> {
    if (!channelId || userIds.length === 0) return
    const { error } = await supabase.from('channel_members').insert(
      userIds.map(uid => ({ channel_id: channelId, user_id: uid }))
    )
    if (error) throw new Error(error.message)
    await load()
  }

  async function addEveryone(): Promise<void> {
    if (!channelId) return

    const { data: channelRow } = await supabase
      .from('channels')
      .select('team_number')
      .eq('id', channelId)
      .single()
    if (!channelRow) return
    const teamNumber: number = channelRow.team_number

    const [{ data: allTeam }, { data: existing }] = await Promise.all([
      supabase.from('team_members').select('user_id, role').eq('team_number', teamNumber)
        .not('role', 'in', '(team_admin,mentor,pending_mentor)'),
      supabase.from('channel_members').select('user_id').eq('channel_id', channelId),
    ])

    const existingIds = new Set((existing ?? []).map(m => (m as { user_id: string }).user_id))
    const toAdd = (allTeam ?? [])
      .filter(m => !existingIds.has((m as { user_id: string }).user_id))
      .map(m => ({ channel_id: channelId, user_id: (m as { user_id: string }).user_id }))

    if (toAdd.length === 0) return
    const { error } = await supabase.from('channel_members').insert(toAdd)
    if (error) throw new Error(error.message)
    await load()
  }

  async function removeMember(userId: string): Promise<void> {
    if (!channelId) return
    const { data, error } = await supabase.from('channel_members')
      .delete()
      .eq('channel_id', channelId)
      .eq('user_id', userId)
      .select('user_id')
    if (error) throw new Error(error.message)
    if (!data || data.length === 0) throw new Error('Member not found or already removed')
    await load()
  }

  async function setPermission(userId: string, permission: ChannelPermission): Promise<void> {
    if (!channelId) return
    // Optimistic update — flip the one member in local state immediately so the
    // button reflects the new value without a full list reload.
    setMembers(prev => prev.map(m => m.user_id === userId ? { ...m, permission } : m))
    const { error } = await supabase.from('channel_members')
      .update({ permission })
      .eq('channel_id', channelId)
      .eq('user_id', userId)
    if (error) {
      // Rollback to true DB state on failure
      await load()
      throw new Error(error.message)
    }
    // Success — optimistic state is already correct, no reload needed
  }

  return {
    members, nonMembers, myPermission, channelType, loading, error,
    reload: load, addMembers, addEveryone, removeMember, setPermission,
  }
}

// Fetches all non-mentor, non-pending team members for a given team.
// Used by channel creation modal to populate the initial member picker.
export async function fetchTeamRoster(teamNumber: number): Promise<TeamRosterEntry[]> {
  const { data, error } = await supabase
    .from('team_members')
    .select('user_id, role, profiles!user_id(display_name, first_name, last_name, avatar_url)')
    .eq('team_number', teamNumber)
    .not('role', 'in', '(team_admin,mentor,pending_mentor)')
  if (error || !data) return []
  return data.map(row => {
    const p = (row as { profiles?: unknown }).profiles as {
      display_name: string; first_name: string | null; last_name: string | null; avatar_url: string | null
    } | null
    return {
      user_id:      (row as { user_id: string }).user_id,
      display_name: p?.display_name ?? '',
      first_name:   p?.first_name ?? null,
      last_name:    p?.last_name ?? null,
      avatar_url:   p?.avatar_url ?? null,
      role:         (row as { role: string }).role,
    }
  })
}
