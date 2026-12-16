import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../../../lib/buttonStyles'
import { MONO_LABEL, SANS, TAG_TEXT, BUTTON_TEXT } from '../../../../lib/fonts'
import { PAGE_TITLE, titleInset } from '../../../../lib/pageHeader'
import { PageTitle } from '../../../../components/ui/PageTitle'
﻿import { useEffect, useState } from 'react'
import { Image, Platform, Pressable, Text, TextInput, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../../../lib/useHydrated'
import { router, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../../../lib/supabase'
import { submitContent } from '../../../../lib/submitContent'
import { guardContent, guardContentError } from '../../../../lib/contentGuard'
import { pickImageFiles, uploadPostMedia } from '../../../../lib/uploadMedia'
import { useTeam } from '../../../../lib/useTeam'
import { accessOf, accessPending } from '../../../../lib/access'
import { theme } from '../../../../lib/theme'
import { PageContainer, Panel, Spinner } from '../../../../components/ui'
import { composeBuildLogBody } from '../../../../lib/buildLogBody'
import { cv } from '../../../../lib/cv'

const IS_WEB = Platform.OS === 'web'


const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const LIVE_40     = LIVE + '66'
const LIVE_10     = LIVE + '1A'
const PANEL_BG    = '#21282F'
const PANEL_INSET = '#161A20'
const SURFACE_ALT = '#262E37'
const TEXT_LOW    = '#636C78'

const MAX_PHOTOS = 4

export default function NewBuildLog() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  const accessUnknown = accessPending(currentMembership, teamLoading)
  const [title, setTitle]                       = useState('')
  const [titleFocused, setTitleFocused]         = useState(false)
  const [done, setDone]                         = useState('')
  const [doneFocused, setDoneFocused]           = useState(false)
  const [leftOff, setLeftOff]                   = useState('')
  const [leftOffFocused, setLeftOffFocused]     = useState(false)
  const [blocking, setBlocking]                 = useState('')
  const [blockingFocused, setBlockingFocused]   = useState(false)
  const [projects, setProjects]                 = useState<{ id: string; title: string }[]>([])
  const [meetings, setMeetings]                 = useState<{ id: string; title: string; starts_at: string }[]>([])
  const [subTeams, setSubTeams]                 = useState<{ id: string; name: string }[]>([])
  // ?project=<id> arrives when posting from inside a project (the + NEW POST
  // chip on project/[id].tsx). It pre-fills the tag AND locks it: the poster
  // is explicitly in that project's context, so letting them retarget the post
  // from here would silently contradict where they started. ?meeting=<id>
  // is the same idea from a meeting's own "Write Build Log" button.
  const { project: lockedProjectId, meeting: lockedMeetingId } =
    useLocalSearchParams<{ project?: string; meeting?: string }>()
  const [projectIds, setProjectIds]             = useState<string[]>(lockedProjectId ? [lockedProjectId] : [])
  const [meetingId, setMeetingId]               = useState<string | null>(lockedMeetingId ?? null)
  const [subTeamId, setSubTeamId]               = useState<string | null>(null)
  const [mediaFiles, setMediaFiles]             = useState<File[]>([])
  const [mediaPreviewUrls, setMediaPreviewUrls] = useState<string[]>([])
  const [submitting, setSubmitting]             = useState(false)
  const [error, setError]                       = useState<string | null>(null)

  // Guarded: a hard refresh or deep link lands here with no history, and a bare
  // router.back() then throws GO_BACK (CLAUDE.md).
  function leave() {
    if (router.canGoBack()) router.back()
    else router.replace('/build-log')
  }

  const canPost =
    accessOf(currentMembership).manageProjectsScouting

  // Every project for the team, parents and sub-projects alike — a build log
  // entry can reasonably belong to either, so this is deliberately NOT filtered
  // to top-level the way the Projects list is.
  useEffect(() => {
    if (!currentTeamNumber) return
    let cancelled = false
    supabase
      .from('projects')
      .select('id, title')
      .eq('team_number', currentTeamNumber)
      .order('title', { ascending: true })
      .then(({ data }) => {
        if (!cancelled) setProjects((data ?? []) as { id: string; title: string }[])
      })
    return () => { cancelled = true }
  }, [currentTeamNumber])

  useEffect(() => {
    if (!currentTeamNumber) return
    let cancelled = false
    supabase
      .from('meetings')
      .select('id, title, starts_at')
      .eq('team_number', currentTeamNumber)
      .eq('kind', 'meeting')
      .order('starts_at', { ascending: false })
      .then(({ data }) => {
        if (!cancelled) setMeetings((data ?? []) as { id: string; title: string; starts_at: string }[])
      })
    return () => { cancelled = true }
  }, [currentTeamNumber])

  useEffect(() => {
    if (!currentTeamNumber) return
    let cancelled = false
    supabase
      .from('sub_teams')
      .select('id, name')
      .eq('team_number', currentTeamNumber)
      .order('name', { ascending: true })
      .then(({ data }) => {
        if (!cancelled) setSubTeams((data ?? []) as { id: string; name: string }[])
      })
    return () => { cancelled = true }
  }, [currentTeamNumber])

  function toggleProject(id: string) {
    if (lockedProjectId) return
    setProjectIds(prev => (prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]))
  }

  async function pickImages() {
    // Reject before opening the picker at all once the cap is reached —
    // was previously unenforced across repeated picks: setMediaFiles(files)
    // replaced the whole array every time, so picking a 5th photo silently
    // wiped out the first 4 instead of being blocked.
    if (mediaFiles.length >= MAX_PHOTOS) return
    const files = await pickImageFiles()
    if (!files.length) return
    const room = MAX_PHOTOS - mediaFiles.length
    const accepted = files.slice(0, room)
    setMediaFiles((prev) => [...prev, ...accepted])
    setMediaPreviewUrls((prev) => [...prev, ...accepted.map((f) => URL.createObjectURL(f))])
  }

  function removeImage(idx: number) {
    setMediaFiles((prev) => prev.filter((_, i) => i !== idx))
    setMediaPreviewUrls((prev) => prev.filter((_, i) => i !== idx))
  }


  async function submit() {
    const t = title.trim()
    if (!t) { setError('Title is required.'); return }
    if (!done.trim()) { setError('What got done is required.'); return }
    if (!currentTeamNumber) { setError('No active team.'); return }
    const composedBody = composeBuildLogBody({ done, leftOff, blocking })
    if (!(await guardContent(t, composedBody))) return
    setSubmitting(true)
    setError(null)

    // Storage paths in the private post-media bucket, not URLs — see
    // lib/uploadMedia.ts. submit-content only accepts paths in the caller's own
    // folder of this team (<team>/<user id>/..., migration 152).
    let mediaPaths: string[] = []
    if (mediaFiles.length > 0) {
      const { data: { user } } = await (await import('../../../../lib/supabase')).supabase.auth.getUser()
      if (!user) { setError('Not signed in.'); setSubmitting(false); return }
      const uploadResult = await uploadPostMedia(mediaFiles, user.id, currentTeamNumber)
      if (uploadResult.error) { setError(uploadResult.error); setSubmitting(false); return }
      mediaPaths = uploadResult.paths
    }

    const data = await submitContent({
      type: 'build_log',
      team_number: currentTeamNumber,
      title: t,
      body: composedBody,
      media: mediaPaths,
      // Persisted by submit-content's build_log branch — see that function's
      // own comment. Sending these against an older, un-deployed version of
      // the function would be silently dropped, not an error, which is why
      // 122's client rollout deploys submit-content first.
      meeting_id: meetingId,
      sub_team_id: subTeamId,
      project_ids: projectIds.length > 0 ? projectIds : null,
    })

    setSubmitting(false)

    if (data.error) { if (!guardContentError(data)) setError(data.error); return }
    // No review step: the build log is team-private, so a successful post is live
    // immediately (submit-content inserts it as approved).
    leave()
  }

  // ── not-authorized state ───────────────────────────────────────────────────
  // canPost reads false until the membership arrives, so while it loads this
  // shell shows a spinner: never the not-allowed message, never the form.
  if (accessUnknown || !canPost) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        <View style={{
          minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
          flexDirection: 'row', alignItems: 'center',
          borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
        }}>
          <View style={{ flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
            <PageTitle title="New Log" crumbs={[
              { label: 'PROJECTS', onPress: () => router.push('/(app)/projects' as any) },
              { label: 'BUILD LOG', onPress: leave },
            ]} />
          </View>
        </View>
        {accessUnknown ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32 }}>
            <Spinner size="large" />
          </View>
        ) : (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32 }}>
          <View style={{
            borderWidth: 1, borderRadius: theme.radius.panel, borderColor: cv('var(--border)', BORDER) as any,
            backgroundColor: cv('var(--panel)', PANEL_BG) as any,
            padding: 20, marginBottom: 16, maxWidth: 420, width: '100%',
          }}>
            <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--muted)', MUTED) as any, textAlign: 'center' }}>
              Only team leads and admins can post build log entries.
            </Text>
          </View>
          <Pressable
            onPress={leave}
            style={({ pressed }) => ({
              paddingVertical: 5, paddingHorizontal: 14,
              borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text style={{ ...BUTTON_TEXT, color: cv('var(--muted)', MUTED) as any }}>
              GO BACK
            </Text>
          </Pressable>
        </View>
        )}
      </View>
    )
  }

  // ── form ───────────────────────────────────────────────────────────────────
  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>

      {/* Header */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        {/* Back (polish v2): breadcrumb "PROJECTS / BUILD LOG / New Log", phone
            ‹ chevron; both ask before discarding a draft. CANCEL stays. */}
        <View style={{ flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
          <PageTitle
            title="New Log"
            crumbs={[
              { label: 'PROJECTS', onPress: () => router.push('/(app)/projects' as any) },
              { label: 'BUILD LOG', onPress: leave },
            ]}
            confirmLeave={!submitting && (!!title.trim() || !!done.trim() || !!leftOff.trim() || !!blocking.trim() || mediaFiles.length > 0)}
          />
        </View>
        <Pressable
          onPress={leave}
          style={({ pressed }) => ({
            paddingVertical: 4, paddingHorizontal: 10,
            borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag,
            borderColor: BUTTON_EDGE,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text style={{
            ...BUTTON_TEXT,
            color: cv('var(--muted)', MUTED) as any,
          }}>
            CANCEL
          </Text>
        </Pressable>
      </View>

      {/* PageContainer — no horizontal padding; Panels go edge-to-edge */}
      <PageContainer readable>

        {/* Title */}
        <Panel noPadBody>
          <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14 }}>
            <Text style={{
              fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
              color: cv('var(--muted)', MUTED) as any, marginBottom: 10,
            }}>
              TITLE *
            </Text>
            <TextInput
              style={{
                fontFamily: SANS, fontSize: 17, fontWeight: '500',
                color: cv('var(--fg)', FG) as any,
                borderWidth: 1,
                borderColor: titleFocused ? cv('var(--fg)', FG) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any,
                borderRadius: theme.radius.control,
                backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
                padding: 12,
                ...(IS_WEB ? { outline: 'none' } : null),
              }}
              placeholder="What did you build or fix?"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              value={title}
              onChangeText={setTitle}
              onFocus={() => setTitleFocused(true)}
              onBlur={() => setTitleFocused(false)}
              maxLength={200}
            />
          </View>
        </Panel>

        {/* What got done (required), what was left off / blocking (optional) —
            compose into build_log_entries.body on submit (composeBuildLogBody in lib/buildLogBody.ts);
            the schema itself keeps its one existing text column. */}
        <Panel noPadBody>
          <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14 }}>
            <Text style={{
              fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
              color: cv('var(--muted)', MUTED) as any, marginBottom: 10,
            }}>
              WHAT GOT DONE *
            </Text>
            <TextInput
              style={{
                fontFamily: SANS, fontSize: 14,
                color: cv('var(--fg)', FG) as any,
                borderWidth: 1,
                borderColor: doneFocused ? cv('var(--fg)', FG) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any,
                borderRadius: theme.radius.control,
                backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
                padding: 12,
                minHeight: 120,
                ...(IS_WEB ? { outline: 'none' } : null),
              }}
              placeholder="What did you build or fix?"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              value={done}
              onChangeText={setDone}
              onFocus={() => setDoneFocused(true)}
              onBlur={() => setDoneFocused(false)}
              multiline
              numberOfLines={5}
              textAlignVertical="top"
              maxLength={5000}
            />
          </View>
        </Panel>

        <Panel noPadBody>
          <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14 }}>
            <Text style={{
              fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
              color: cv('var(--muted)', MUTED) as any, marginBottom: 10,
            }}>
              WHAT STILL NEEDS TO BE DONE? (OPTIONAL)
            </Text>
            <TextInput
              style={{
                fontFamily: SANS, fontSize: 14,
                color: cv('var(--fg)', FG) as any,
                borderWidth: 1,
                borderColor: leftOffFocused ? cv('var(--fg)', FG) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any,
                borderRadius: theme.radius.control,
                backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
                padding: 12,
                minHeight: 80,
                ...(IS_WEB ? { outline: 'none' } : null),
              }}
              placeholder="Next steps, follow-up work, anything queued for next time."
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              value={leftOff}
              onChangeText={setLeftOff}
              onFocus={() => setLeftOffFocused(true)}
              onBlur={() => setLeftOffFocused(false)}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              maxLength={2000}
            />
          </View>
        </Panel>

        <Panel noPadBody>
          <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14 }}>
            <Text style={{
              fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
              color: cv('var(--muted)', MUTED) as any, marginBottom: 10,
            }}>
              WHAT CHALLENGES WERE ENCOUNTERED? (OPTIONAL)
            </Text>
            <TextInput
              style={{
                fontFamily: SANS, fontSize: 14,
                color: cv('var(--fg)', FG) as any,
                borderWidth: 1,
                borderColor: blockingFocused ? cv('var(--fg)', FG) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any,
                borderRadius: theme.radius.control,
                backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
                padding: 12,
                minHeight: 80,
                ...(IS_WEB ? { outline: 'none' } : null),
              }}
              placeholder="Parts, access, a decision you're waiting on…"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              value={blocking}
              onChangeText={setBlocking}
              onFocus={() => setBlockingFocused(true)}
              onBlur={() => setBlockingFocused(false)}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              maxLength={2000}
            />
          </View>
        </Panel>

        {/* Tag a meeting — optional, locked when arriving from a meeting's own
            "Write Build Log" button (?meeting=<id>). Single-select: a build
            log entry belongs to at most one meeting. */}
        {meetings.length > 0 && (
          <Panel noPadBody>
            <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14 }}>
              <Text style={{
                fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                color: cv('var(--muted)', MUTED) as any, marginBottom: 10,
              }}>
                {lockedMeetingId ? 'LOGGED FROM MEETING' : 'TAG A MEETING (OPTIONAL)'}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
                {(lockedMeetingId
                  ? meetings.filter(m => m.id === lockedMeetingId)
                  : [{ id: null as string | null, title: 'NO MEETING', starts_at: '' }, ...meetings]
                ).map((m) => {
                  const active = meetingId === m.id
                  return (
                    <Pressable
                      key={m.id ?? '__none__'}
                      onPress={() => !lockedMeetingId && setMeetingId(m.id)}
                      style={({ pressed }) => ({
                        paddingVertical: 4, paddingHorizontal: 10,
                        borderWidth: 1, borderRadius: theme.radius.tag,
                        borderColor: BUTTON_EDGE,
                        backgroundColor: active ? BUTTON_FILL_ACTIVE : BUTTON_FILL,
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <Text style={{
                        ...TAG_TEXT,
                        color: active ? cv('var(--fg)', FG) as any : cv('var(--muted)', MUTED) as any,
                      }}>
                        {m.id === null
                          ? m.title
                          : `${m.title.toUpperCase()} · ${new Date(m.starts_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`}
                      </Text>
                    </Pressable>
                  )
                })}
              </View>
            </View>
          </Panel>
        )}

        {/* Tag a sub-team — not optional: NO SUB-TEAM is itself a real,
            already-selected choice (subTeamId defaults to null), so there's
            never a genuinely empty state here to require against. */}
        {subTeams.length > 0 && (
          <Panel noPadBody>
            <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14 }}>
              <Text style={{
                fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                color: cv('var(--muted)', MUTED) as any, marginBottom: 10,
              }}>
                TAG A SUB-TEAM
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
                {[{ id: null as string | null, name: 'NO SUB-TEAM' }, ...subTeams].map((st) => {
                  const active = subTeamId === st.id
                  return (
                    <Pressable
                      key={st.id ?? '__none__'}
                      onPress={() => setSubTeamId(st.id)}
                      style={({ pressed }) => ({
                        paddingVertical: 4, paddingHorizontal: 10,
                        borderWidth: 1, borderRadius: theme.radius.tag,
                        borderColor: active
                          ? cv('var(--border-str)', BORDER_STR) as any
                          : BUTTON_EDGE,
                        backgroundColor: ((active) ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any,
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <Text style={{
                        ...BUTTON_TEXT,
                        color: active ? cv('var(--fg)', FG) as any : cv('var(--muted)', MUTED) as any,
                      }}>
                        {st.id === null ? st.name : st.name.toUpperCase()}
                      </Text>
                    </Pressable>
                  )
                })}
              </View>
            </View>
          </Panel>
        )}

        {/* Tag projects — multi-select (migration 122's project_ids), additive
            with the subsystem tags above. Rendered only when the team actually
            has projects, so a team that never uses the Projects tab sees no
            empty control. Locked to a single, un-toggleable chip when arriving
            from inside a project (the + NEW POST style chip on project/[id].tsx). */}
        {projects.length > 0 && (
          <Panel noPadBody>
            <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14 }}>
              <Text style={{
                fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                color: cv('var(--muted)', MUTED) as any, marginBottom: 10,
              }}>
                {lockedProjectId ? 'POSTING TO PROJECT' : 'TAG PROJECTS (OPTIONAL)'}
              </Text>
              {/* Chip row, not a horizontal ScrollView — a horizontal
                  ScrollView's contentContainer has no default alignItems on
                  web and stretches its children to full height (CLAUDE.md). */}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
                {(lockedProjectId ? projects.filter(p => p.id === lockedProjectId) : projects).map((p) => {
                  const active = projectIds.includes(p.id)
                  return (
                    <Pressable
                      key={p.id}
                      onPress={() => toggleProject(p.id)}
                      style={({ pressed }) => ({
                        paddingVertical: 4, paddingHorizontal: 10,
                        borderWidth: 1, borderRadius: theme.radius.tag,
                        borderColor: active
                          ? cv('var(--border-str)', BORDER_STR) as any
                          : BUTTON_EDGE,
                        backgroundColor: ((active) ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any,
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <Text style={{
                        ...BUTTON_TEXT,
                        color: active ? cv('var(--fg)', FG) as any : cv('var(--muted)', MUTED) as any,
                      }}>
                        {p.title.toUpperCase()}
                      </Text>
                    </Pressable>
                  )
                })}
              </View>
            </View>
          </Panel>
        )}

        {/* Photos */}
        <Panel noPadBody>
          <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14 }}>
            <Text style={{
              fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
              color: cv('var(--muted)', MUTED) as any, marginBottom: 10,
            }}>
              PHOTOS (UP TO 4)
            </Text>
            {mediaFiles.length >= MAX_PHOTOS ? (
              <Text style={{
                fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5,
                color: cv('var(--muted)', MUTED) as any,
                marginBottom: mediaPreviewUrls.length ? 12 : 0,
              }}>
                Photo limit reached ({MAX_PHOTOS}/{MAX_PHOTOS})
              </Text>
            ) : (
              <Pressable
                onPress={pickImages}
                style={({ pressed }) => ({
                  alignSelf: 'flex-start' as const,
                  paddingVertical: 4, paddingHorizontal: 12,
                  borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag,
                  borderColor: BUTTON_EDGE,
                  opacity: pressed ? 0.7 : 1,
                  marginBottom: mediaPreviewUrls.length ? 12 : 0,
                })}
              >
                <Text style={{
                  ...BUTTON_TEXT,
                  color: cv('var(--muted)', MUTED) as any,
                }}>
                  + ADD PHOTOS
                </Text>
              </Pressable>
            )}
            {mediaPreviewUrls.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {mediaPreviewUrls.map((url, i) => (
                  <Pressable
                    key={i}
                    style={{ width: 80, height: 80, borderRadius: theme.radius.control, overflow: 'hidden', position: 'relative' }}
                    onPress={() => removeImage(i)}
                  >
                    <Image source={{ uri: url }} style={{ width: 80, height: 80 }} resizeMode="cover" />
                    {/* The whole photo tile is the press target; this box is the visual
                        ✕, sized to the site's standard 28px. White because it sits on the photo. */}
                    <View style={{
                      position: 'absolute', top: 0, right: 0,
                      backgroundColor: 'rgba(0,0,0,0.6)',
                      width: 28, height: 28,
                      alignItems: 'center', justifyContent: 'center',
                    }}>
                      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: '#fff', fontWeight: '500' }}>✕</Text>
                    </View>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        </Panel>

        {/* Error */}
        {!!error && (
          <Panel noPadBody>
            <View style={{ paddingHorizontal: 16, paddingVertical: 14, borderLeftWidth: 3, borderLeftColor: cv('var(--danger)', theme.colors.danger) as any }}>
              <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
            </View>
          </Panel>
        )}

        {/* Submit */}
        <Pressable
          onPress={submit}
          disabled={submitting}
          style={({ pressed }) => ({
            paddingVertical: 12, paddingHorizontal: 16,
            borderWidth: 1, borderRadius: theme.radius.control, alignItems: 'center',
            borderColor: cv('var(--border-str)', BORDER_STR) as any,
            backgroundColor: BUTTON_FILL,
            opacity: submitting || pressed ? 0.6 : 1,
          })}
        >
          <Text style={{
            fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
            color: cv('var(--fg)', FG) as any,
          }}>
            {submitting ? 'POSTING...' : 'PUBLISH ENTRY'}
          </Text>
        </Pressable>

      </PageContainer>
    </View>
  )
}
