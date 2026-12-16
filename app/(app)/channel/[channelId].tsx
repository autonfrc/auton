import type { ComponentRef, RefObject } from 'react'
import { ModalBtn } from '../../../components/ui/ModalBtn'
import { UNSEND_NOTICE } from '../../../lib/auditors'
import { AuditorNotice } from '../../../components/ui/AuditorNotice'
import { BUTTON_EDGE, BUTTON_FILL } from '../../../lib/buttonStyles'
import { FIELD_LABEL_TEXT } from '../../../lib/fonts'
import { DeleteConfirmModal } from '../../../components/ui/DeleteConfirmModal'
import { usePageState } from '../../../lib/pageState'
import { useCloseOnRouteChange } from '../../../lib/routeChange'
import { fetchMemberNames } from '../../../lib/memberNames'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError, DialogScroll } from '../../../components/ui/ModalSheet'
import { DateField } from '../../../components/ui/DateField'
import { createElement, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Animated,
  Dimensions,
  Easing,
  FlatList,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import { router, useLocalSearchParams, useFocusEffect } from 'expo-router'
import { supabase } from '../../../lib/supabase'
import { FORMER_MEMBER } from '../../../lib/formerMember'
import { guardContent } from '../../../lib/contentGuard'
import { useTeam } from '../../../lib/useTeam'
import { useTeamModules } from '../../../lib/teamModules'
import { accessOf, roleLabel } from '../../../lib/access'
import { MemberPicker } from '../../../components/ui/MemberPicker'
import {
  useChannelMessages,
  sendMessage,
  deleteMessage,
  editMessage,
  deleteChannel,
  type Message,
  type MessageAttachment,
  type ReplyRef,
  type ProfilesMap,
  type ProfileEntry,
} from '../../../lib/useChannels'
import { useChannelMembers, type ChannelMember, type ChannelPermission, type TeamRosterEntry } from '../../../lib/useChannelMembers'
import { useReactions, type ReactionGroup } from '../../../lib/useReactions'
import type { ChannelType } from '../../../lib/useChannels'
import { useAnnouncements, type AnnouncementItem } from '../../../lib/useAnnouncements'
import { isPollClosed, usePolls, type PollRow, type PollVoteRow } from '../../../lib/usePolls'
import { formatDateInput, isValidDateString } from '../../../lib/dateTimeInput'
import { getTeamFileLink } from '../../../lib/teamFiles'
import type { TeamFile } from '../../../lib/teamFiles'
import { useFileUpload } from '../../../lib/useFileUpload'
import { theme } from '../../../lib/theme'
import { PAGE_TITLE, titleInset } from '../../../lib/pageHeader'
import { CutTitleLine } from '../../../components/ui/CutTitleLine'
import { PageTitle } from '../../../components/ui/PageTitle'
import { SwapIn } from '../../../components/ui/SwapIn'
import { Avatar, Panel, StatusLED, Spinner } from '../../../components/ui'
import { Z } from '../../../lib/zIndex'
import { MotionModal, useGhostExitRef } from '../../../components/ui/MotionModal'
import { useReducedMotion } from '../../../lib/useReducedMotion'
import { MOTION } from '../../../lib/motion'
import { kv } from '../../../lib/kv'
import { cv } from '../../../lib/cv'
type ViewRef_TextInput = ComponentRef<typeof TextInput>
type ViewRef_View = ComponentRef<typeof View>

// ── Design tokens ─────────────────────────────────────────────────────────────

const IS_WEB = Platform.OS === 'web'
// Runtime require (not a static import) so this never enters the native
// bundle's dependency graph as something that must actually execute —
// react-dom is web-only and would crash on native if evaluated at module
// load. Only used by MessageMenu's web click-through portal below.
const ReactDOM = IS_WEB ? require('react-dom') : null
// Every platform that already ships a native emoji picker on the keyboard/
// text field gets our in-app one hidden: iOS (native keyboard emoji key)
// and macOS web (Cmd+Ctrl+Space system picker works in any text field,
// including this one). navigator.platform is deprecated but still the
// simplest reliable Mac-vs-other-desktop-OS signal available in a browser;
// userAgentData isn't supported in Safari, which is the browser this check
// matters most for.
const PAGE_HEADER_HEIGHT = theme.layout.pageHeaderHeight
const MONO      = theme.fonts.mono       // 'MonaspaceKrypton_400Regular' — Expo-registered name, works on web + native
const MONO_BOLD = theme.fonts.monoBold   // 'MonaspaceNeon_700Bold'
const SANS      = theme.fonts.sans       // 'MonaSans_400Regular'
const SANS_MED  = theme.fonts.sansMedium // 'MonaSans_500Medium' — small labels (≤11 px, replaces sub-12 mono)


const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const SURFACE     = '#21282F'
const SURFACE_ALT = '#262E37'
// Message-row hover tint — 15% dimmer than SURFACE_ALT (blended 15% less toward
// it, starting from BG), with its own fast in/out transition (see MessageBubble).
const SURFACE_ALT_HOVER = '#242B34'
const PANEL_INSET = '#161A20'
const DIM         = '#636C78'
const DANGER      = '#CC3333'
const STEEL_BLUE   = '#4682B4'  // own-message wire node/avatar border — muted, distinct from LIVE's vivid blue

// Inline "expand in place" edit UI — message body / announcement body become a
// textarea with Cancel/Save chips beneath, right-aligned. Mirrors Ideas'
// CommentRow edit pattern (CHIP_BTN/CHIP_LABEL/COMMENT_INPUT) exactly, per
// explicit standardization request. Local to this file, not imported — per
// the "shared style only" 3-dot-menu convention documented in CLAUDE.md,
// applied here to the edit form too.
const EDIT_CHIP_BTN = {
  paddingVertical: 5,
  paddingHorizontal: 10,
  borderWidth: 1,
  borderRadius: theme.radius.control,
  borderColor: cv('var(--border)', theme.colors.border) as any,
}
const EDIT_CHIP_LABEL = {
  fontFamily: MONO,
  fontSize: 10,
  fontWeight: '600' as const,
  letterSpacing: 0.5,
  color: cv('var(--muted)', theme.colors.textMid) as any,
}
const EDIT_TEXTAREA = {
  borderWidth: 1,
  borderRadius: theme.radius.control,
  color: cv('var(--fg)', theme.colors.textHi) as any,
  padding: 12,
  minHeight: 60,
  fontFamily: SANS,
  fontSize: 14,
  lineHeight: 20,
  textAlignVertical: 'top' as const,
  alignSelf: 'stretch' as const,
}

const LIVE_10 = LIVE + '1A'
const LIVE_40 = LIVE + '66'
const DANGER_10 = DANGER + '1A'
const DANGER_40 = DANGER + '66'

// Members sidebar — desktop-width breakpoint + fixed panel width, mirrors
// BottomNav.tsx's own SIDEBAR_BP so this panel and the left nav agree on
// what counts as "desktop." Below the breakpoint the panel goes full-width.
const MEMBERS_BP    = 768
const MEMBERS_WIDTH = 320

// ── Static data ───────────────────────────────────────────────────────────────

// Time-only for today (device local time zone, via Date's own default
// behavior); date + time for anything older — abbreviated month + day, year
// appended only when it differs from the current year. Shared by chat
// messages and announcement cards (item 5).
function fmtMessageTime(dateStr: string): string {
  const d = new Date(dateStr)
  const now = new Date()
  const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === now.toDateString()) return timeStr
  const dateOpts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }
  if (d.getFullYear() !== now.getFullYear()) dateOpts.year = 'numeric'
  return `${d.toLocaleDateString([], dateOpts)} · ${timeStr}`
}

const CRISIS_RESOURCES = {
  message: "If you're struggling, help is available.",
  line: '988 Suicide & Crisis Lifeline — call or text 988',
  chat: 'chat.988lifeline.org',
}

// Must exactly match message_reactions' CHECK constraint (migration 059:
// '👍','❤️','😂','🎉','🤔') — any emoji here that isn't DB-allowed gets
// optimistically added client-side, rejected by the INSERT (CHECK violation),
// then wiped by the resulting fetchAll() resync.
const REACTIONS = ['👍', '❤️', '😂', '🎉', '🤔']

// ── Screen ────────────────────────────────────────────────────────────────────

export default function ChannelScreen() {
  const { width: screenWidth } = useSsrSafeWindowDimensions()
  const compactBack = screenWidth <= 390
  const { channelId, highlight } = useLocalSearchParams<{ channelId: string; highlight?: string }>()
  const { currentTeamNumber, currentMembership } = useTeam()
  const { messages, profilesMap, loading, error, reload, fetchOneById, appendOptimistic, removeMessage } = useChannelMessages(channelId ?? null)
  // Optimistic sends still in flight or failed, keyed by their placeholder id.
  const [pendingSends, setPendingSends] = useState<Record<string, { state: 'sending' | 'failed'; body: string; attachmentId: string | null; replyToId: string | null }>>({})
  // Polls on chat messages (migration 141). usePolls is channel-scoped, so this
  // one subscription covers every poll in the regular feed.
  const [chatPollOpen, setChatPollOpen] = useState(false)
  const pollsOn = useTeamModules().isOn('chat.polls')  // feature controls (202)
  const [chatPollDraft, setChatPollDraft] = useState<PollDraft>(EMPTY_POLL_DRAFT)
  const [chatPollSending, setChatPollSending] = useState(false)
  const [sentPollMessageIds, setSentPollMessageIds] = useState<Set<string>>(() => new Set())
  const [chatPollErr, setChatPollErr] = useState<string | null>(null)
  const { upload, uploading, error: uploadError } = useFileUpload()

  const [channelName, setChannelName]             = useState<string>('')
  // An unsent message stays as a draft for this channel while the tab is
  // open (memory only, per user and team; lib/pageState.ts).
  const [messageText, setMessageText]             = usePageState(`chat:draft:${channelId}`, '')
  const [inputFocused, setInputFocused]           = useState(false)
  const [pendingAttachment, setPendingAttachment] = useState<TeamFile | null>(null)
  const [replyTarget, setReplyTarget]             = useState<Message | null>(null)
  const [sendError, setSendError]                 = useState<string | null>(null)
  const [resources, setResources]                 = useState<typeof CRISIS_RESOURCES | null>(null)
  const [membersOpen, setMembersOpen]             = useState(false)
  const [deleteModalOpen, setDeleteModalOpen]     = useState(false)
  // Unsend asks first (migration 192): the message is archived for the team admin.
  const [unsendId, setUnsendId]                   = useState<string | null>(null)
  const [unsending, setUnsending]                 = useState(false)
  const [deleting, setDeleting]                   = useState(false)
  const [deleteError, setDeleteError]             = useState<string | null>(null)
  const [userId, setUserId]                       = useState<string | null>(null)
  const { polls: chatPolls, votes: chatVotes, vote: voteChatPoll, closePoll: closeChatPoll } = usePolls(channelId ?? null, userId)
  const pollsByMessage = useMemo(() => {
    const map: Record<string, PollRow> = {}
    for (const p of chatPolls) if (p.message_id) map[p.message_id] = p
    return map
  }, [chatPolls])
  const [editingMessageId, setEditingMessageId]   = useState<string | null>(null)
  const [messageDraft, setMessageDraft]           = useState('')
  const [savingMessageEdit, setSavingMessageEdit] = useState(false)
  const [messageEditError, setMessageEditError]   = useState<string | null>(null)
  const [openMessageMenuId, setOpenMessageMenuId] = useState<string | null>(null)

  const listRef      = useRef<FlatList<Message>>(null)
  const stickMessages = useStickToBottom(listRef)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const inputRef     = useRef<ViewRef_TextInput>(null)

  // Reply ref map: keyed by the ORIGINAL message's id, value is its preview data.
  // PostgREST self-referential joins return children (replies-TO-this), not parent
  // (what-THIS-replies-to). Fetch parent data directly in a batch instead.
  const [replyRefMap, setReplyRefMap] = useState<Record<string, NonNullable<ReplyRef>>>({})
  const [replyAuthorProfiles, setReplyAuthorProfiles] = useState<ProfilesMap>({})
  const [highlightedId, setHighlightedId] = useState<string | null>(null)

  // Escape dismisses whichever message's ⋯ menu is open.
  useEffect(() => {
    if (!IS_WEB || !openMessageMenuId) return
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setOpenMessageMenuId(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openMessageMenuId])

  useEffect(() => {
    const pending = [...new Set(
      messages
        .filter(m => m.reply_to_id !== null && !(m.reply_to_id in replyRefMap))
        .map(m => m.reply_to_id!)
    )]
    if (pending.length === 0) return
    supabase
      .from('messages')
      .select('id, author_id, body, deleted')
      .in('id', pending)
      .then(async ({ data }) => {
        if (!data?.length) return
        setReplyRefMap(prev => {
          const next = { ...prev }
          for (const row of data) next[row.id] = row as NonNullable<ReplyRef>
          return next
        })
        // Fetch profiles for reply-ref authors not already known, so deleted
        // messages still show the sender's name.
        const unknownIds = [...new Set(
          data.map(r => r.author_id).filter((id): id is string =>
            id !== null && !(id in profilesMap) && !(id in replyAuthorProfiles)
          )
        )]
        if (!unknownIds.length) return
        // Authors who are not channel members: current teammates or people who
        // left. Only their display name and avatar (member_display_names, 159).
        const names = await fetchMemberNames(unknownIds)
        if (!Object.keys(names).length) return
        setReplyAuthorProfiles(prev => {
          const next = { ...prev }
          for (const [pid, n] of Object.entries(names)) {
            next[pid] = { display_name: n.display_name ?? FORMER_MEMBER, first_name: null, last_name: null, avatar_url: n.avatar_url }
          }
          return next
        })
      })
  }, [messages])  // eslint-disable-line react-hooks/exhaustive-deps

  // profilesMap is authoritative; replyAuthorProfiles fills gaps for authors
  // whose only message in the window was deleted.
  const mergedProfiles = useMemo(
    () => ({ ...replyAuthorProfiles, ...profilesMap }),
    [profilesMap, replyAuthorProfiles]
  )

  const scrollToMessage = useCallback((id: string) => {
    const index = messages.findIndex(m => m.id === id)
    if (index < 0) return
    listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 })
    setHighlightedId(id)
    setTimeout(() => setHighlightedId(null), 1800)
  }, [messages])

  // Migration 148: managing a channel and its members is manage_roster;
  // announcements and polls are manage_schedule.
  const channelAccess = accessOf(currentMembership)
  const isMentor = channelAccess.manageRoster
  const canPostAnnouncements = channelAccess.manageSchedule

  const {
    members: channelMembers,
    nonMembers,
    myPermission,
    channelType,
    loading: membersLoading,
    addMembers,
    addEveryone,
    removeMember,
    setPermission: setMemberPermission,
  } = useChannelMembers(
    channelId ?? null,
    userId,
    currentMembership?.role ?? null,
  )

  const isAnnouncementsChannel = channelType === 'announcements'
  const isSystemChannel = channelType !== null && channelType !== 'standard'

  const {
    byMessage: reactionsByMessage,
    fetchAll: fetchReactions,
    trackMessages,
    toggleReaction,
  } = useReactions(channelId ?? null, userId)

  const isAdmin = isMentor || myPermission === 'channel_lead'

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => setUserId(user?.id ?? null))
  }, [])

  // Mark channel as read on enter and again on leave so unread counts reset.
  // This is a separate, localStorage-only mechanism (auton:lr:) from the one
  // below — it drives chat.tsx's per-channel unread counts and the Chat nav
  // badge, not the notifications table.
  useFocusEffect(useCallback(() => {
    const mark = () => {
      if (!channelId || !userId) return
      try { kv.set(`auton:lr:${userId}:${channelId}`, new Date().toISOString()) } catch {}
    }
    mark()
    return mark
  }, [channelId, userId]))

  // Reading an announcement in its own channel should also clear it from the
  // Notifications panel/screen and their unread badges — it otherwise stays
  // "unread" for anyone who never separately visited the notifications list.
  // Deps on isAnnouncementsChannel (not just mount) because channelType
  // resolves asynchronously from useChannelMembers, arriving a render or two
  // after this screen first gains focus.
  useFocusEffect(useCallback(() => {
    if (!isAnnouncementsChannel || !userId) return
    // .then() is load-bearing, not cleanup — supabase-js query builders are
    // lazy thenables whose fetch only runs inside their own .then(); a bare
    // statement with no .then()/await never sends the request at all (see
    // notifications.tsx's identical fix for the full explanation).
    supabase
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('kind', 'announcement')
      .is('read_at', null)
      .then(() => {})
  }, [isAnnouncementsChannel, userId]))

  useEffect(() => {
    if (!channelId) return
    supabase
      .from('channels')
      .select('name')
      .eq('id', channelId)
      .single()
      .then(({ data }) => { if (data) setChannelName(data.name) })
  }, [channelId])

  // Two scheduled attempts, not one: a virtualized FlatList's content height
  // (and the height of any not-yet-decoded message image) can still be
  // growing well after the first scrollToEnd fires, landing short of the
  // true bottom. onContentSizeChange (on the FlatList below) re-fires
  // scrollToEnd as content grows, but a second scheduled attempt here
  // catches the case where content settles between onContentSizeChange
  // ticks with no further size change to re-trigger it.
  function scrollToBottomSoon() {
    setTimeout(() => listRef.current?.scrollToOffset({ offset: 999999, animated: false }), 100)
    setTimeout(() => listRef.current?.scrollToOffset({ offset: 999999, animated: false }), 350)
  }

  useEffect(() => {
    if (messages.length > 0) scrollToBottomSoon()
    if (messages.length > 0) setTimeout(() => listRef.current?.scrollToOffset({ offset: 999999, animated: false }), 80)
  }, [messages.length])

  // On refocus (navigating back into this channel, not just the initial
  // mount), re-fetch and jump to the newest message instantly — the
  // length-keyed effect above only fires when the message count changes,
  // which misses a same-count refresh after the user scrolled up and left.
  useFocusEffect(useCallback(() => {
    if (!channelId) return
    reload().then(() => scrollToBottomSoon())
  }, [channelId, reload]))

  useEffect(() => {
    const ids = messages.map(m => m.id)
    trackMessages(ids)
    if (ids.length > 0) fetchReactions()
  }, [messages, trackMessages, fetchReactions])

  // ── Send ────────────────────────────────────────────────────────────────────

  const canSend = (!!messageText.trim() || !!pendingAttachment) && !uploading

  // Runs the server call for an optimistic placeholder. On success the
  // placeholder is swapped for the real row; on failure it stays on screen
  // marked failed, with a retry, so nothing the user typed is silently lost.
  const sendPending = useCallback(async (
    tempId: string,
    payload: { body: string; attachmentId: string | null; replyToId: string | null },
  ) => {
    if (!channelId) return
    setPendingSends(p => ({ ...p, [tempId]: { ...payload, state: 'sending' } }))
    try {
      const result = await sendMessage(channelId, payload.body, payload.attachmentId, payload.replyToId)
      removeMessage(tempId)
      setPendingSends(p => { const n = { ...p }; delete n[tempId]; return n })
      if (result.resources) setResources(result.resources)
      fetchOneById(result.id)
    } catch (e) {
      setPendingSends(p => ({ ...p, [tempId]: { ...payload, state: 'failed' } }))
      setSendError(String(e).replace('Error: ', ''))
    }
  }, [channelId, removeMessage, fetchOneById])

  const handleSend = useCallback(async () => {
    const body = messageText.trim()
    if ((!body && !pendingAttachment) || !channelId) return
    if (!(await guardContent(body))) return
    const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const attachmentId = pendingAttachment?.id ?? null
    const replyToId = replyTarget?.id ?? null
    appendOptimistic({
      id: tempId, channel_id: channelId, author_id: userId, body: body || null,
      deleted: false, edited: false, mod_flagged: false, created_at: new Date().toISOString(),
      attachment_id: attachmentId, reply_to_id: replyToId, profiles: null, team_files: null,
    })
    setMessageText('')
    setPendingAttachment(null)
    setReplyTarget(null)
    setSendError(null)
    setResources(null)
    setTimeout(() => listRef.current?.scrollToOffset({ offset: 999999, animated: false }), 100)
    sendPending(tempId, { body, attachmentId, replyToId })
  }, [messageText, pendingAttachment, replyTarget, channelId, userId, appendOptimistic, sendPending])

  const retrySend = useCallback((tempId: string) => {
    const pending = pendingSends[tempId]
    if (!pending) return
    sendPending(tempId, { body: pending.body, attachmentId: pending.attachmentId, replyToId: pending.replyToId })
  }, [pendingSends, sendPending])

  // A chat poll is a normal message (its body is the question) plus a polls
  // row pointing at it. If the poll row is rejected, the message is unsent so
  // no question is left on screen without its options.
  async function handleSendChatPoll() {
    if (!channelId || !userId || chatPollSending) return
    if (!pollDraftIsValid(chatPollDraft)) { setChatPollErr('A poll needs a question, at least two options, and a complete close date (or none).'); return }
    const question = chatPollDraft.question.trim()
    const options = chatPollDraft.options.map(o => o.trim()).filter(Boolean)
    if (!(await guardContent(question, ...options))) return
    setChatPollSending(true)
    setChatPollErr(null)
    try {
      const sent = await sendMessage(channelId, question)
      // Shown once, as the poll: hide this message's text before its poll row arrives.
      setSentPollMessageIds(prev => new Set(prev).add(sent.id))
      const { error: pollInsertErr } = await supabase.from('polls').insert({
        channel_id: channelId,
        message_id: sent.id,
        question,
        options,
        poll_type: chatPollDraft.pollType,
        closes_at: chatPollDraft.closesOn ? new Date(`${chatPollDraft.closesOn}T23:59:59`).toISOString() : null,
        created_by: userId,
      })
      if (pollInsertErr) {
        await deleteMessage(sent.id).catch(() => {})
        throw new Error(pollInsertErr.message)
      }
      fetchOneById(sent.id)
      setChatPollOpen(false)
      setChatPollDraft(EMPTY_POLL_DRAFT)
    } catch (e) {
      setChatPollErr(String(e).replace('Error: ', ''))
    }
    setChatPollSending(false)
  }

  // ── Unsend ──────────────────────────────────────────────────────────────────

  function handleUnsend(messageId: string) {
    setUnsendId(messageId)
  }

  async function confirmUnsend() {
    if (!unsendId) return
    setUnsending(true)
    try {
      await deleteMessage(unsendId)
    } catch (e) {
      setSendError(String(e).replace('Error: ', ''))
    }
    setUnsending(false)
    setUnsendId(null)
  }

  // ── Edit ────────────────────────────────────────────────────────────────────

  function startEditMessage(msg: Message) {
    setEditingMessageId(msg.id)
    setMessageDraft(msg.body ?? '')
    setMessageEditError(null)
  }

  function cancelEditMessage() {
    setEditingMessageId(null)
    setMessageDraft('')
    setMessageEditError(null)
  }

  async function saveEditMessage() {
    const body = messageDraft.trim()
    if (!editingMessageId || !body) return
    // editMessage writes straight to messages, bypassing submit-message, so this
    // is the only check an edit gets — without it, clean text could be sent and
    // then edited into something blocked.
    if (!(await guardContent(body))) return
    setSavingMessageEdit(true)
    setMessageEditError(null)
    try {
      await editMessage(editingMessageId, body)
      setEditingMessageId(null)
      setMessageDraft('')
    } catch (e) {
      setMessageEditError(String(e).replace('Error: ', ''))
    }
    setSavingMessageEdit(false)
  }

  // ── Attachment ──────────────────────────────────────────────────────────────

  function handleAttachPress() {
    if (Platform.OS === 'web') {
      if (fileInputRef.current) fileInputRef.current.click()
    }
  }

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file || !currentTeamNumber || !channelId) return
    if (fileInputRef.current) fileInputRef.current.value = ''
    setSendError(null)
    try {
      const registered = await upload(file, currentTeamNumber, 'chat', channelId)
      setPendingAttachment(registered)
    } catch (e) {
      setSendError(String(e).replace('Error: ', ''))
    }
  }

  const goBack = () => router.canGoBack() ? router.back() : router.replace('/(app)/chat')

  async function handleDeleteChannel() {
    if (!channelId) return
    setDeleting(true)
    setDeleteError(null)
    try {
      await deleteChannel(channelId)
      router.replace('/(app)/chat')
    } catch (e) {
      setDeleteError(String(e).replace('Error: ', ''))
      setDeleting(false)
    }
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <View
      // Window scrolling (lib/windowScroll.ts): the message stream keeps its own
      // scroll, anchored to the newest message with the composer pinned, so
      // this screen fills the window and the window is locked while it shows.
      {...({ dataSet: { wsFill: '1' } } as object)}
      style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any, overflow: 'visible' }}
    >
      <KeyboardAvoidingView
        style={S.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 24}
      >
        {/* ── Header ── */}
        <View style={S.header}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: screenWidth < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(screenWidth) }}>
            {/* Back (polish v2): desktop breadcrumb "CHAT / #name", phone ‹
                chevron; both keep the old chip's behaviour (history back,
                else the channel list). */}
            <PageTitle
              title={channelName || '…'}
              crumbs={[{ label: 'CHAT', onPress: goBack }]}
              titleLeft={
                <Text style={[S.channelHash, isSystemChannel ? { color: cv('var(--live)', theme.colors.info) as any } : null]}>#</Text>
              }
            />
          </View>
          {!isAnnouncementsChannel && (
            <Pressable
              style={[S.headerIconBtn, membersOpen && S.headerIconBtnActive]}
              onPress={() => setMembersOpen(true)}
            >
              <PersonIcon color={membersOpen ? STEEL_BLUE : MUTED} size={18} />
            </Pressable>
          )}
          {/* Delete — mentor_admin only, and only for user-created (standard)
              channels; #team/#mentors/#leads/#announcements can never be
              deleted. See CLAUDE.md "3-dot context menus" — this is its own
              local trigger, not routed through a shared menu component. */}
          {isMentor && channelType === 'standard' && (
            <Pressable
              style={S.headerIconBtn}
              onPress={() => { setDeleteError(null); setDeleteModalOpen(true) }}
            >
              <TrashIcon color={MUTED} size={18} />
            </Pressable>
          )}
        </View>

        {/* A channel name the header cut with "…", shown whole (owner, 2026-11-15). */}
        <CutTitleLine style={{ paddingTop: 10, paddingBottom: 2 }} />

        {/* ── Crisis banner ── */}
        {!isAnnouncementsChannel && resources && (
          <View style={S.crisisCard}>
            <Text style={S.crisisTitle}>{resources.message}</Text>
            <Text style={S.crisisLine}>{resources.line}</Text>
            <Pressable onPress={() => setResources(null)}>
              <Text style={S.crisisDismiss}>Dismiss</Text>
            </Pressable>
          </View>
        )}

        {/* ── Announcements channel feed ── */}
        {isAnnouncementsChannel && (
          <AnnouncementsView
            teamNumber={currentTeamNumber}
            channelId={channelId ?? null}
            canPost={canPostAnnouncements}
            isMentor={channelAccess.manageSchedule}
            userId={userId}
            highlightId={highlight ?? null}
          />
        )}

        {/* ── Regular message list ── */}
        {!isAnnouncementsChannel && (loading && messages.length === 0 ? (
          <SkeletonMessageList />
        ) : error ? (
          <View style={S.centered}>
            <Text style={S.errorText}>{error}</Text>
          </View>
        ) : (
          <FlatList
            ref={listRef}
            {...({ dataSet: { wsContain: 'y' } } as object)}
            {...stickMessages}
            data={messages}
            keyExtractor={(m) => m.id}
            renderItem={({ item, index }) => (
              <PendingWrap pending={pendingSends[item.id]} onRetry={() => retrySend(item.id)}>
              <MessageBubble
                // A poll message's body is its question, which the poll card
                // below already shows, so the bubble renders without it.
                message={pollsByMessage[item.id] || sentPollMessageIds.has(item.id) ? { ...item, body: null } : item}
                prevMessage={index > 0 ? messages[index - 1] : null}
                isFirst={index === 0}
                isLast={index === messages.length - 1}
                reactions={reactionsByMessage[item.id] ?? []}
                onToggleReaction={(emoji) => toggleReaction(item.id, emoji)}
                onReply={() => setReplyTarget(item)}
                onUnsend={() => handleUnsend(item.id)}
                onScrollToMessage={scrollToMessage}
                replyRefMap={replyRefMap}
                highlighted={item.id === highlightedId}
                profilesMap={mergedProfiles}
                currentUserId={userId}
                editing={editingMessageId === item.id}
                anyEditing={editingMessageId !== null}
                messageDraft={messageDraft}
                savingEdit={savingMessageEdit}
                editError={messageEditError}
                // A poll message's body is the poll question; editing it here would
                // change the message text without touching the poll, so Edit is off.
                onStartEdit={pollsByMessage[item.id] ? undefined : () => startEditMessage(item)}
                onCancelEdit={cancelEditMessage}
                onChangeDraft={setMessageDraft}
                onSaveEdit={saveEditMessage}
                menuOpen={openMessageMenuId === item.id}
                onOpenMenu={() => setOpenMessageMenuId(item.id)}
                onCloseMenu={() => setOpenMessageMenuId((cur) => (cur === item.id ? null : cur))}
              />
              {pollsByMessage[item.id] && (
                <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
                  <PollCard
                    poll={pollsByMessage[item.id]}
                    votes={chatVotes}
                    userId={userId}
                    canClose={channelAccess.manageSchedule || pollsByMessage[item.id].created_by === userId}
                    onVote={async (i) => { const err = await voteChatPoll(pollsByMessage[item.id], i); if (err) setChatPollErr(err) }}
                    onClose={async () => { const err = await closeChatPoll(pollsByMessage[item.id].id); if (err) setChatPollErr(err) }}
                  />
                </View>
              )}
              </PendingWrap>
            )}
            ListEmptyComponent={() => (
              <View style={S.emptyContainer}>
                <Text style={S.emptyText}>No messages yet — say hello!</Text>
              </View>
            )}
            contentContainerStyle={S.listContent}
            showsVerticalScrollIndicator={false}
            onContentSizeChange={() => {
              if (messages.length > 0) listRef.current?.scrollToOffset({ offset: 999999, animated: false })
            }}
            onScrollToIndexFailed={({ index, averageItemLength }) => {
              listRef.current?.scrollToOffset({ offset: index * averageItemLength, animated: false })
              setTimeout(() => {
                listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 })
              }, 120)
            }}
          />
        ))}

        {/* ── Regular channel input area ── */}
        {!isAnnouncementsChannel && (
          <ComposerBar phone={screenWidth < 768}>
          <View style={[S.inputRow, {
            backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
            borderWidth: 1,
            borderColor: inputFocused ? cv('var(--fg)', FG) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any,
          }]}>
            {/* Outside the branch below: read-only members see it too. */}
            <AuditorNotice teamNumber={currentTeamNumber} style={{ paddingHorizontal: 12, paddingTop: 6 }} />
            {myPermission === 'read_only' && !membersLoading ? (
              <View style={S.readOnlyNotice}>
                <Text style={S.readOnlyText}>You are read-only in this channel.</Text>
                <Text style={S.readOnlyHint}>Ask a mentor or your team admin for send access.</Text>
              </View>
            ) : (<>
              {!!(sendError || uploadError) && (
                <Text style={S.inputError}>{sendError ?? uploadError}</Text>
              )}

              {/* Reply bar */}
              {replyTarget && (
                <View style={S.replyBar}>
                  <View style={S.replyBarContent}>
                    <Text style={S.replyBarLabel} numberOfLines={1}>
                      ↩ {msgDisplayName(replyTarget.author_id ? (mergedProfiles[replyTarget.author_id] ?? undefined) : null)}
                    </Text>
                    {!!replyTarget.body && (
                      <Text style={S.replyBarBody} numberOfLines={1}>{replyTarget.body}</Text>
                    )}
                  </View>
                  <Pressable style={S.replyBarCancel} onPress={() => setReplyTarget(null)}>
                    <Text style={S.replyBarCancelLabel}>✕</Text>
                  </Pressable>
                </View>
              )}

              {/* Pending attachment chip */}
              {pendingAttachment && (
                <View style={S.pendingAttachBar}>
                  <Text style={S.pendingAttachName} numberOfLines={1}>{pendingAttachment.filename}</Text>
                  <Text style={S.pendingAttachSize}>{formatSize(pendingAttachment.size_bytes)}</Text>
                  <Pressable style={S.pendingAttachRemove} onPress={() => setPendingAttachment(null)}>
                    <Text style={S.pendingAttachRemoveLabel}>✕</Text>
                  </Pressable>
                </View>
              )}

              {chatPollOpen && (
                <View style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 12 }}>
                  <PollBuilder
                    draft={chatPollDraft}
                    onChange={setChatPollDraft}
                    footer={(
                      <>
                        {!!chatPollErr && <Text style={[S.inputError, { flexBasis: '100%' }]}>{chatPollErr}</Text>}
                        <Pressable style={S.pollRemovePollChip} onPress={() => { setChatPollOpen(false); setChatPollErr(null) }}>
                          <Text style={S.pollRemovePollLabel}>REMOVE POLL</Text>
                        </Pressable>
                        <Pressable
                          style={({ pressed }) => [S.pollSendBtn, (chatPollSending || pressed) && { opacity: 0.6 }]}
                          onPress={handleSendChatPoll}
                          disabled={chatPollSending}
                        >
                          <Text style={S.pollSendBtnLabel}>{chatPollSending ? 'SENDING...' : 'SEND POLL'}</Text>
                        </Pressable>
                      </>
                    )}
                  />
                </View>
              )}

              {/* Input row — outline now lives on inputRow's outside rim instead */}
              <View style={[S.inputWrap, { borderWidth: 0 }]}>
                {Platform.OS === 'web' && (
                  <input
                    ref={fileInputRef as any}
                    id={`channel-file-upload-${channelId ?? 'x'}`}
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.gif,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx,.step,.stp,.iges,.igs,.sldprt,.sldasm"
                    style={{ display: 'none' }}
                    onChange={handleFileSelected as any}
                  />
                )}
                <Pressable style={[S.iconBtn, uploading && S.iconBtnDisabled]} onPress={handleAttachPress} disabled={uploading} accessibilityRole="button" accessibilityLabel="Attach a file">
                  <Text style={S.iconBtnLabel}>{uploading ? '…' : '+'}</Text>
                </Pressable>
                <TextInput
                  ref={inputRef}
                  nativeID={`channel-message-input-${channelId ?? 'x'}`}
                  style={[
                    S.input,
                    IS_WEB && ({ outline: 'none', caretColor: cv('var(--fg)', theme.colors.textHi) as any, color: cv('var(--fg)', theme.colors.textHi) as any, overflowX: 'hidden' } as any),
                  ]}
                  placeholder={inputFocused ? '' : 'Message…'}
                  placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                  value={messageText}
                  onChangeText={setMessageText}
                  onFocus={() => {
                    setInputFocused(true)
                    if (Platform.OS === 'web') {
                      requestAnimationFrame(() => {
                        const el = inputRef.current as unknown as HTMLTextAreaElement | null
                        if (el) {
                          el.style.caretColor = FG
                          el.setSelectionRange(el.value.length, el.value.length)
                        }
                      })
                    }
                  }}
                  onBlur={() => setInputFocused(false)}
                  multiline
                  maxLength={2000}
                  onSubmitEditing={handleSend}
                  blurOnSubmit={false}
                />
                {pollsOn && <Pressable
                  style={({ pressed }) => [S.pollToggleChip, { opacity: pressed ? 0.7 : 1 }]}
                  onPress={() => { setChatPollOpen(o => !o); setChatPollErr(null) }}
                >
                  <Text style={S.pollToggleLabel}>+ POLL</Text>
                </Pressable>}
                <Pressable style={[S.sendBtn, !canSend && S.sendBtnDisabled]} onPress={handleSend} disabled={!canSend} hitSlop={6} accessibilityRole="button" accessibilityLabel="Send message">
                  <Text style={[S.sendBtnLabel, !canSend && S.sendBtnLabelDisabled]}>↑</Text>
                </Pressable>
              </View>
            </>)}
          </View>
          </ComposerBar>
        )}
      </KeyboardAvoidingView>

      {/* ── Members panel ── */}
      {!isAnnouncementsChannel && membersOpen && (
        <MembersPanel
          members={channelMembers}
          nonMembers={nonMembers}
          channelType={channelType}
          isAdmin={isAdmin}
          isMentor={isMentor}
          loading={membersLoading}
          onClose={() => setMembersOpen(false)}
          onAddMembers={addMembers}
          onAddEveryone={addEveryone}
          onRemoveMember={removeMember}
          onSetPermission={setMemberPermission}
        />
      )}

      {/* ── Unsend confirm (migration 192) ── */}
      <ModalSheet
        visible={!!unsendId}
        onClose={() => { if (!unsending) setUnsendId(null) }}
        title="Unsend Message?"
        busy={unsending}
        footer={<>
          <ModalBtn label="CANCEL" variant="secondary" disabled={unsending} onPress={() => setUnsendId(null)} />
          <ModalBtn label="UNSEND" variant="destructive" loading={unsending} onPress={confirmUnsend} />
        </>}
      >
        <ModalBody testID="unsend-notice">{`It disappears from the channel for everyone. ${UNSEND_NOTICE}`}</ModalBody>
      </ModalSheet>

      {/* ── Delete channel confirm ── */}
      <DeleteConfirmModal
        visible={deleteModalOpen}
        title={`Delete #${channelName}?`}
        body="This channel and all its messages will be deleted for everyone on the team. Your team admin can still see the messages for one year. This cannot be undone."
        busy={deleting}
        error={deleteError}
        onCancel={() => setDeleteModalOpen(false)}
        onConfirm={handleDeleteChannel}
      />

    </View>
  )
}

// ── Skeleton ──────────────────────────────────────────────────────────────────

function SkeletonMessageList() {
  const rows = [
    { showAuthor: true,  w1: '58%', w2: '38%', two: false },
    { showAuthor: false, w1: '72%', w2: null,   two: false },
    { showAuthor: true,  w1: '44%', w2: null,   two: false },
    { showAuthor: false, w1: '80%', w2: '55%',  two: true  },
    { showAuthor: false, w1: '40%', w2: null,   two: false },
    { showAuthor: true,  w1: '65%', w2: '48%',  two: true  },
    { showAuthor: false, w1: '52%', w2: null,   two: false },
  ]
  return (
    <View style={{ flex: 1, paddingHorizontal: 16, paddingTop: 16 }}>
      {rows.map((r, i) => (
        <View key={i} style={{ marginTop: r.showAuthor ? 16 : 3 }}>
          {r.showAuthor && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <View style={{ width: 22, height: 22, borderRadius: theme.radius.full, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderWidth: 1, borderColor: BORDER_STR }} />
              <View style={{ height: 11, borderRadius: theme.radius.tag, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, width: 76 }} />
              <View style={{ height: 10, borderRadius: theme.radius.tag, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, width: 34 }} />
            </View>
          )}
          <View style={{ paddingLeft: 30, gap: 4 }}>
            <View style={{ height: 15, borderRadius: theme.radius.tag, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, width: r.w1 as any }} />
            {r.two && r.w2 && (
              <View style={{ height: 15, borderRadius: theme.radius.tag, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, width: r.w2 as any }} />
            )}
          </View>
        </View>
      ))}
    </View>
  )
}

// ── Stay on the newest message (owner, 2026-12-16) ────────────────────────────
// When the list's own height shrinks (the keyboard opening) and it was at the
// newest message, it stays there instead of leaving the newest messages under
// the composer.
function useStickToBottom<T>(listRef: RefObject<FlatList<T> | null>) {
  const atBottom = useRef(true)
  const lastH = useRef(0)
  const onScroll = useCallback((e: { nativeEvent: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } } }) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent
    atBottom.current = contentSize.height - (contentOffset.y + layoutMeasurement.height) < 48
  }, [])
  const onLayout = useCallback((e: { nativeEvent: { layout: { height: number } } }) => {
    const h = e.nativeEvent.layout.height
    const shrank = lastH.current > 0 && h < lastH.current
    lastH.current = h
    if (shrank && atBottom.current) requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: 999999, animated: false }))
  }, [listRef])
  return { onScroll, onLayout, scrollEventThrottle: 32 }
}

// ── Composer bar (owner, 2026-12-16) ──────────────────────────────────────────
// On a phone the composer is a bar flush with the bottom of the screen: its
// background runs into the safe area (under the rounded corners and the home
// indicator) and the input sits just above the home indicator (--sab, the
// bottom inset, 0 while the keyboard is open; app/+html.tsx). Wider screens
// keep the floating box, raised by the inset (an iPad's home indicator).
function ComposerBar({ phone, children }: { phone: boolean; children: ReactNode }) {
  if (!IS_WEB) return <>{children}</>
  if (!phone) return <View style={{ paddingBottom: 'var(--sab, 0px)' } as any}>{children}</View>
  return (
    <View
      {...({ dataSet: { composerBar: '1' } } as object)}
      style={{
        marginHorizontal: -16, paddingHorizontal: 12, paddingTop: 8,
        paddingBottom: 'calc(8px + var(--sab, 0px))' as any,
        backgroundColor: cv('var(--panel)', theme.colors.surface) as any,
        borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any,
      }}
    >
      {children}
    </View>
  )
}

// ── Poll composer ─────────────────────────────────────────────────────────────
// Inline in the announcements composer, never a modal, so the author can see
// the announcement text and the poll together before sending.

const POLL_MIN_OPTIONS = 2
const POLL_MAX_OPTIONS = 6

type PollTypeValue = 'single' | 'multiple'

type PollDraft = {
  question: string
  pollType: PollTypeValue
  options: string[]
  closesOn: string // YYYY-MM-DD, '' when unset
}

const EMPTY_POLL_DRAFT: PollDraft = { question: '', pollType: 'single', options: ['', ''], closesOn: '' }

// A draft only becomes a real poll once it has a question and at least two
// options with text. Anything less is dropped silently at send time — the
// announcement must never be blocked by a half-filled poll.
function pollDraftIsValid(d: PollDraft): boolean {
  // A close date is optional, but a partly typed one is not a date at all.
  const closeOk = !d.closesOn || isValidDateString(d.closesOn)
  return !!d.question.trim() && d.options.filter(o => o.trim()).length >= POLL_MIN_OPTIONS && closeOk
}

// Returns an error message, or null on success. Empty options are stripped
// here rather than at validation time, so "A / (blank) / B" posts as a
// two-option poll instead of leaving a blank choice on the card.
async function insertPoll(
  draft: PollDraft,
  channelId: string,
  announcementId: string,
  userId: string,
): Promise<string | null> {
  const { error } = await supabase.from('polls').insert({
    channel_id: channelId,
    announcement_id: announcementId,
    question: draft.question.trim(),
    options: draft.options.map(o => o.trim()).filter(Boolean),
    poll_type: draft.pollType,
    // End of the chosen day in the viewer's own zone — a poll set to close
    // "on the 14th" stays open through the 14th.
    closes_at: draft.closesOn ? new Date(`${draft.closesOn}T23:59:59`).toISOString() : null,
    created_by: userId,
  })
  return error ? error.message : null
}

function PollFieldLabel({ children }: { children: string }) {
  return <Text style={S.pollFieldLabel}>{children}</Text>
}

// Standard text-entry treatment: surfaceAlt fill, border at rest, --fg (white)
// on focus, 8px radius, outline suppressed on web. Local because every input
// in this file already carries its own focus state.
function PollTextField({ value, onChangeText, placeholder, autoFocus, onRemove }: {
  value: string
  onChangeText: (t: string) => void
  placeholder: string
  autoFocus?: boolean
  onRemove?: () => void
}) {
  const [focused, setFocused] = useState(false)
  const input = (
    <TextInput
      style={[
        S.pollInput,
        { borderColor: (focused ? cv('var(--fg)', FG) : cv('var(--border-str)', theme.colors.borderHighlight)) as any },
        IS_WEB && ({ outline: 'none' } as any),
      ]}
      value={value}
      onChangeText={onChangeText}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      placeholder={placeholder}
      placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
      autoFocus={autoFocus}
      maxLength={200}
    />
  )
  if (!onRemove) return input
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ flex: 1, minWidth: 0 }}>{input}</View>
      <Pressable onPress={onRemove} hitSlop={8} style={({ pressed }) => [S.pollRemoveBtn, { opacity: pressed ? 0.6 : 1 }]}>
        <Text style={S.pollRemoveLabel}>✕</Text>
      </Pressable>
    </View>
  )
}

function PollTypeChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [
      S.pollTypeChip,
      // Neutral selected state — --border-str + --fg. A selected option is not
      // a live/status signal, so never blue here.
      active && { borderColor: cv('var(--border-str)', BORDER_STR) as any },
      { opacity: pressed ? 0.7 : 1 },
    ]}>
      <Text style={[S.pollTypeChipLabel, active && { color: cv('var(--fg)', FG) as any, fontWeight: '600' }]}>
        {label}
      </Text>
    </Pressable>
  )
}


function PollBuilder({ draft, onChange, footer }: { draft: PollDraft; onChange: (d: PollDraft) => void; footer?: React.ReactNode }) {
  const atMax = draft.options.length >= POLL_MAX_OPTIONS
  const atMin = draft.options.length <= POLL_MIN_OPTIONS

  return (
    <View style={S.pollBuilder}>
      <PollFieldLabel>Question</PollFieldLabel>
      <PollTextField
        value={draft.question}
        onChangeText={t => onChange({ ...draft, question: t })}
        placeholder="Poll question"
      />

      <PollFieldLabel>Type</PollFieldLabel>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
        <PollTypeChip
          label="SINGLE CHOICE"
          active={draft.pollType === 'single'}
          onPress={() => onChange({ ...draft, pollType: 'single' })}
        />
        <PollTypeChip
          label="MULTIPLE CHOICE"
          active={draft.pollType === 'multiple'}
          onPress={() => onChange({ ...draft, pollType: 'multiple' })}
        />
      </View>

      <PollFieldLabel>Options</PollFieldLabel>
      <View style={{ gap: 6 }}>
        {draft.options.map((opt, i) => (
          <PollTextField
            key={i}
            value={opt}
            onChangeText={t => onChange({ ...draft, options: draft.options.map((o, idx) => idx === i ? t : o) })}
            placeholder={`Option ${i + 1}`}
            // Two options is the floor — below that there is nothing to vote
            // between, so the ✕ disappears rather than erroring on press.
            onRemove={atMin ? undefined : () => onChange({ ...draft, options: draft.options.filter((_, idx) => idx !== i) })}
          />
        ))}
      </View>
      {!atMax && (
        <Pressable
          onPress={() => onChange({ ...draft, options: [...draft.options, ''] })}
          hitSlop={6}
          style={({ pressed }) => [S.pollAddOptionBtn, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Text style={S.pollAddOptionLabel}>+ Add option</Text>
        </Pressable>
      )}

      <PollFieldLabel>Close date (optional)</PollFieldLabel>
      <DateField value={draft.closesOn} onChange={v => onChange({ ...draft, closesOn: v })} />
      {/* Owner, 2026-11-13: REMOVE POLL / SEND POLL live in the poll panel's
          own footer, clear of the text box below. */}
      {!!footer && <View style={S.pollBuilderFooter}>{footer}</View>}
    </View>
  )
}

// ── Poll display ──────────────────────────────────────────────────────────────
// Renders below an announcement's body. Voter names are shown to every team
// member, not just mentors: poll_votes_select already hands every member the
// full vote rows including identity, so hiding names in the UI would be a
// false privacy signal. See migration 088's header.

const POLL_NAMES_SHOWN = 2

function pollVoterNames(rows: PollVoteRow[]): string {
  const names = rows.map(r => r.profiles?.display_name ?? FORMER_MEMBER)
  if (names.length === 0) return ''
  const shown = names.slice(0, POLL_NAMES_SHOWN).join(', ')
  const rest = names.length - POLL_NAMES_SHOWN
  return rest > 0 ? `${shown} +${rest}` : shown
}

function PollOptionRow({ label, count, total, mine, revealed, voters, disabled, onPress }: {
  label: string
  count: number
  total: number
  mine: boolean
  revealed: boolean
  voters: string
  disabled: boolean
  onPress: () => void
}) {
  const [hovered, setHovered] = useState(false)
  const reduceMotion = useReducedMotion()
  const pct = total > 0 ? Math.round((count / total) * 100) : 0
  return (
    <View style={{ gap: 3 }}>
      <Pressable
        onPress={onPress}
        disabled={disabled}
        style={({ pressed }) => [
          S.pollOption,
          // Owner, 2026-11-13: options have a visible fill against the panel;
          // the chosen one is lighter (--secondary), with the --border-str
          // border. Neutral, never blue: a chosen option is not a status.
          mine && S.pollOptionMine,
          hovered && !mine && !disabled && S.pollOptionHover,
          { opacity: disabled && !mine ? 0.75 : 1 },
          // Pressed = opacity only, never a transform (owner, 2026-12-15).
          pressed && !disabled && { opacity: 0.72 },
          IS_WEB && ({ transition: reduceMotion ? 'none' : 'background-color 120ms ease-out, border-color 120ms ease-out' } as any),
        ]}
        {...(IS_WEB && !disabled ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } : null)}
      >
        {/* Result fill sits behind the label as a sibling, sized by vote share.
            pointerEvents:'none' so it never intercepts the press. */}
        {revealed && pct > 0 && (
          <View pointerEvents="none" style={[S.pollOptionFill, { width: `${pct}%` }]} />
        )}
        <Text style={[
          S.pollOptionLabel,
          mine && { color: cv('var(--fg)', FG) as any, fontWeight: '600' },
          hovered && !mine && { color: cv('var(--fg)', FG) as any },
        ]}>
          {label}
        </Text>
        {revealed && <Text style={S.pollOptionPct}>{pct}%</Text>}
      </Pressable>
      <Text style={S.pollOptionMeta}>
        {count === 1 ? '1 vote' : `${count} votes`}{voters ? ` · ${voters}` : ''}
      </Text>
    </View>
  )
}

function PollCard({ poll, votes, userId, canClose, onVote, onClose }: {
  poll: PollRow
  votes: PollVoteRow[]
  userId: string | null
  canClose: boolean
  onVote: (optionIndex: number) => void
  onClose: () => void
}) {
  const closed = isPollClosed(poll)
  const rows = votes.filter(v => v.poll_id === poll.id)
  const mine = userId ? rows.find(v => v.user_id === userId) : undefined
  const hasVoted = !!mine && mine.selected_options.length > 0
  // The proportional fill appears once the viewer has answered, or once the
  // poll is closed — not before, so an early voter isn't anchored by the
  // running result. Raw counts show throughout (they are readable via the API
  // regardless, per the not-a-secret-ballot decision).
  const revealed = hasVoted || closed
  // Respondents, not votes: a multiple-choice poll has more selections than
  // people, so this counts distinct rows.
  const respondents = rows.filter(v => v.selected_options.length > 0).length

  return (
    <View style={S.pollCard}>
      <Text style={S.pollQuestion}>{poll.question}</Text>
      <View style={S.pollMetaRow}>
        <Text style={S.pollTypeLabel}>
          {poll.poll_type === 'multiple' ? 'Multiple choice' : 'Single choice'}
        </Text>
        {closed && <Text style={S.pollClosedLabel}>Poll closed</Text>}
      </View>

      <View style={{ gap: 8, marginTop: 10 }}>
        {poll.options.map((opt, i) => {
          const forOpt = rows.filter(v => v.selected_options.includes(i))
          return (
            <PollOptionRow
              key={i}
              label={opt}
              count={forOpt.length}
              total={respondents}
              mine={!!mine?.selected_options.includes(i)}
              revealed={revealed}
              voters={pollVoterNames(forOpt)}
              disabled={closed || !userId}
              onPress={() => onVote(i)}
            />
          )
        })}
      </View>

      <View style={S.pollFooter}>
        <Text style={S.pollRespondents}>
          {respondents === 1 ? '1 person responded' : `${respondents} people responded`}
        </Text>
        {canClose && !closed && (
          <Pressable onPress={onClose} hitSlop={6} style={({ pressed }) => [S.pollCloseChip, { opacity: pressed ? 0.7 : 1 }]}>
            <Text style={S.pollCloseLabel}>CLOSE POLL</Text>
          </Pressable>
        )}
      </View>
    </View>
  )
}

// ── Announcements channel view ────────────────────────────────────────────────

type AnnouncementsViewProps = {
  teamNumber: number | null
  channelId: string | null
  canPost: boolean
  isMentor: boolean
  userId: string | null
  highlightId: string | null
}

function AnnouncementsView({ teamNumber, channelId, canPost, isMentor, userId, highlightId }: AnnouncementsViewProps) {
  const { items, loading, dismissedIds, dismiss, sendAnnouncement, updateAnnouncement, deleteAnnouncement } = useAnnouncements(teamNumber)
  const { width: screenWidth } = useSsrSafeWindowDimensions()
  const { polls, votes, vote, closePoll, reload: reloadPolls } = usePolls(channelId, userId)
  const [pollErr, setPollErr] = useState<string | null>(null)
  // Unsent announcement text stays as a draft (memory only; lib/pageState.ts).
  const [body, setBody] = usePageState(`announce:draft:${channelId}`, '')
  const [bodyFocused, setBodyFocused] = useState(false)
  const [pollOpen, setPollOpen] = useState(false)
  const annPollsOn = useTeamModules().isOn('chat.polls')  // feature controls (202)
  const [pollDraft, setPollDraft] = useState<PollDraft>(EMPTY_POLL_DRAFT)
  const [sending, setSending] = useState(false)
  const [sendErr, setSendErr] = useState<string | null>(null)
  const [menuItem, setMenuItem] = useState<AnnouncementItem | null>(null)
  const [menuAnchor, setMenuAnchor] = useState<{ top: number; right: number } | null>(null)
  const [editingAnnId, setEditingAnnId] = useState<string | null>(null)
  const [annDraft, setAnnDraft] = useState('')
  const [savingAnnEdit, setSavingAnnEdit] = useState(false)
  const [annEditError, setAnnEditError] = useState<string | null>(null)
  const [litId, setLitId] = useState<string | null>(null)
  const listRef = useRef<FlatList<AnnouncementItem>>(null)
  const stickItems = useStickToBottom(listRef)
  // Guards against re-triggering the scroll/flash on every items update (e.g.
  // realtime inserts) once a given highlightId has already been handled.
  // highlightId itself is not available on the very first render — expo-router
  // resolves the query param a render or two after mount — so this must react
  // to the prop directly rather than snapshot it into useState at mount time.
  const highlightedOnceRef = useRef<string | null>(null)

  // Deep-link from the activity feed: scroll to the target card instead of the
  // bottom, and flash it — same pattern as chat's scrollToMessage.
  useEffect(() => {
    if (!highlightId || items.length === 0) return
    if (highlightedOnceRef.current === highlightId) return
    const index = items.findIndex(i => i.id === highlightId)
    if (index < 0) return
    highlightedOnceRef.current = highlightId
    setTimeout(() => {
      listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 })
    }, 80)
    setLitId(highlightId)
    setTimeout(() => setLitId(null), 1800)
  }, [highlightId, items])

  useEffect(() => {
    if (highlightId) return
    if (items.length > 0) setTimeout(() => listRef.current?.scrollToEnd({ animated: false }), 80)
  }, [items.length, highlightId])

  function closePollBuilder() {
    setPollOpen(false)
    setPollDraft(EMPTY_POLL_DRAFT)
  }

  async function handleSend() {
    const text = body.trim()
    if (!text || sending) return
    // The announcement text, plus the poll's question and every option when a
    // valid poll is attached — all of it becomes visible to the team.
    if (!(await guardContent(text, ...(pollOpen && pollDraftIsValid(pollDraft) ? [pollDraft.question, ...pollDraft.options] : [])))) return
    setSending(true)
    setSendErr(null)
    try {
      const annId = await sendAnnouncement(text)
      setBody('')
      // The announcement is committed at this point. An incomplete poll is
      // dropped silently (spec), but a poll that WAS valid and still failed to
      // insert is surfaced — the author needs to know their poll is missing,
      // and the announcement is already sent so it can't be rolled back.
      if (pollOpen && annId && channelId && userId && pollDraftIsValid(pollDraft)) {
        const err = await insertPoll(pollDraft, channelId, annId, userId)
        if (err) setSendErr(`Announcement posted, but the poll failed: ${err}`)
        // Realtime covers poll_votes, not polls — a new poll has to be pulled
        // in explicitly, and the author is the one client that needs it now.
        else await reloadPolls()
      }
      closePollBuilder()
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 100)
    } catch (e) {
      setSendErr(String(e).replace('Error: ', ''))
    }
    setSending(false)
  }

  const canSendAnn = !!body.trim() && !sending

  // Poll-only send: the poll IS the announcement, so there is no separate
  // text body to fill in (the announcement text box is hidden entirely while
  // pollOpen — see the composer below). announcements.body is NOT NULL
  // (migration 001), so the poll's own question is what fills that column;
  // the card renders it above the poll exactly as any other announcement.
  const canSendPoll = pollDraftIsValid(pollDraft) && !sending

  async function handleSendPoll() {
    if (!canSendPoll || !channelId || !userId) return
    if (!(await guardContent(pollDraft.question, ...pollDraft.options))) return
    setSending(true)
    setSendErr(null)
    try {
      const annId = await sendAnnouncement(pollDraft.question.trim())
      if (annId) {
        const err = await insertPoll(pollDraft, channelId, annId, userId)
        if (err) setSendErr(`Poll posted, but failed to attach: ${err}`)
        else await reloadPolls()
      }
      closePollBuilder()
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 100)
    } catch (e) {
      setSendErr(String(e).replace('Error: ', ''))
    }
    setSending(false)
  }

  function startEditAnn(item: AnnouncementItem) {
    setEditingAnnId(item.id)
    setAnnDraft(item.body)
    setAnnEditError(null)
  }

  function cancelEditAnn() {
    setEditingAnnId(null)
    setAnnDraft('')
    setAnnEditError(null)
  }

  async function saveEditAnn() {
    const text = annDraft.trim()
    if (!editingAnnId || !text) return
    if (!(await guardContent(text))) return
    setSavingAnnEdit(true)
    setAnnEditError(null)
    try {
      await updateAnnouncement(editingAnnId, text)
      setEditingAnnId(null)
      setAnnDraft('')
    } catch (e) {
      setAnnEditError(String(e).replace('Error: ', ''))
    }
    setSavingAnnEdit(false)
  }

  return (
    <>
      {loading && items.length === 0 ? (
        <View style={{ flex: 1 }}>
          <SkeletonAnnouncementList />
        </View>
      ) : (
        <FlatList
          ref={listRef}
          {...({ dataSet: { wsContain: 'y' } } as object)}
          {...stickItems}
          style={{ flex: 1 }}
          data={items}
          keyExtractor={item => item.id}
          renderItem={({ item, index }) => (
            <AnnouncementCard
              item={item}
              poll={polls.find(p => p.announcement_id === item.id) ?? null}
              pollVotes={votes}
              // Combined with the poll's own created_by inside the card: a
              // lead may close only their own poll, a mentor_admin any poll —
              // matching migration 088's polls_lead_update /
              // polls_mentor_update split, so the chip never appears where the
              // write would be rejected.
              isMentorForPoll={isMentor}
              onVote={async (poll, optionIndex) => {
                const err = await vote(poll, optionIndex)
                setPollErr(err)
              }}
              onClosePoll={async (pollId) => {
                const err = await closePoll(pollId)
                setPollErr(err)
              }}
              userIdForPoll={userId}
              isLast={index === items.length - 1}
              dismissed={dismissedIds.has(item.id)}
              highlighted={item.id === litId}
              userId={userId}
              canManage={canPost}
              onOpenMenu={(target, anchor) => { setMenuItem(target); setMenuAnchor(anchor) }}
              onDismiss={() => dismiss(item.id)}
              editing={editingAnnId === item.id}
              draft={annDraft}
              savingEdit={savingAnnEdit}
              editError={editingAnnId === item.id ? annEditError : null}
              onChangeDraft={setAnnDraft}
              onCancelEdit={cancelEditAnn}
              onSaveEdit={saveEditAnn}
            />
          )}
          ListEmptyComponent={() => (
            <View style={S.emptyContainer}>
              <Text style={S.emptyText}>No announcements yet.</Text>
            </View>
          )}
          contentContainerStyle={S.listContent}
          showsVerticalScrollIndicator={false}
          onContentSizeChange={() => {
            if (items.length > 0 && !highlightId) listRef.current?.scrollToEnd({ animated: false })
          }}
          onScrollToIndexFailed={({ index, averageItemLength }) => {
            listRef.current?.scrollToOffset({ offset: index * averageItemLength, animated: false })
            setTimeout(() => {
              listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 })
            }, 120)
          }}
        />
      )}

      {/* The reference line is the header divider above (the "‹ BACK
          #announcements" row's bottom border) — measured at the same
          x=250..1390 as inputRow's own outer box, i.e. it's edge-to-edge
          with the content section's standard gutter and has no additional
          inset of its own. paddingLeft/Right:0 makes inputWrap match that
          exactly, instead of the card list's narrower listContent inset
          (paddingHorizontal:16), which was the wrong reference — that made
          the box thinner, not wider. paddingBottom:0 makes inputWrap's own
          bottom edge flush with inputRow's, which already lines up with the
          sidebar's bottom edge (both measured at y=890) — inputRow's shared
          paddingBottom:5 was holding the visible bubble 5px short of it.
          Chat keeps the shared inputRow padding — this is announcements-only. */}
      <ComposerBar phone={screenWidth < 768}>
      <View style={[S.inputRow, { backgroundColor: 'transparent', paddingLeft: 0, paddingRight: 0, paddingBottom: 0 }]}>
        <AuditorNotice teamNumber={teamNumber} style={{ paddingBottom: 6 }} />
        {/* Outside the canPost branch on purpose: members vote too, and a
            failed vote must be visible to someone who can't post. */}
        {!!pollErr && <Text style={S.inputError}>{pollErr}</Text>}
        {canPost ? (
          <>
            {!!sendErr && <Text style={S.inputError}>{sendErr}</Text>}

            {/* Poll composer, built the same way as the chat composer: the builder
                opens above the text box, REMOVE POLL and SEND POLL sit beneath
                it, and the inline "+ POLL" chip lives in the input row. */}
            {pollOpen && (
              <View style={{ paddingTop: 8, paddingBottom: 12 }}>
                <PollBuilder
                  draft={pollDraft}
                  onChange={setPollDraft}
                  footer={(
                    <>
                      <Pressable style={S.pollRemovePollChip} onPress={closePollBuilder}>
                        <Text style={S.pollRemovePollLabel}>REMOVE POLL</Text>
                      </Pressable>
                      <Pressable
                        onPress={handleSendPoll}
                        disabled={!canSendPoll}
                        style={({ pressed }) => [S.pollSendBtn, (!canSendPoll || pressed) && S.pollSendBtnDisabled]}
                      >
                        <Text style={S.pollSendBtnLabel}>{sending ? 'SENDING…' : 'SEND POLL'}</Text>
                      </Pressable>
                    </>
                  )}
                />
              </View>
            )}

            <View style={[
              S.inputWrap,
              bodyFocused
                ? { borderColor: cv('var(--fg)', FG) as any, borderTopColor: cv('var(--fg)', FG) as any }
                : { borderTopColor: cv('var(--border)', BORDER) as any },
            ]}>
              <TextInput
                style={[S.input, IS_WEB && ({ outline: 'none', caretColor: cv('var(--fg)', theme.colors.textHi) as any, color: cv('var(--fg)', theme.colors.textHi) as any, overflowX: 'hidden' } as any)]}
                placeholder="Post an announcement…"
                placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                value={body}
                onChangeText={setBody}
                onFocus={() => setBodyFocused(true)}
                onBlur={() => setBodyFocused(false)}
                multiline
                maxLength={2000}
                onSubmitEditing={handleSend}
                blurOnSubmit={false}
              />
              {annPollsOn && <Pressable
                style={({ pressed }) => [S.pollToggleChip, { opacity: pressed ? 0.7 : 1 }]}
                onPress={() => setPollOpen(o => !o)}
              >
                <Text style={S.pollToggleLabel}>+ POLL</Text>
              </Pressable>}
              <Pressable style={[S.sendBtn, !canSendAnn && S.sendBtnDisabled]} onPress={handleSend} disabled={!canSendAnn} hitSlop={6} accessibilityRole="button" accessibilityLabel="Post announcement">
                {/* B18: the arrow and the spinner fade into each other's place. */}
                <SwapIn k={sending ? 'busy' : 'idle'}>
                  {sending ? <Spinner size="small" /> : <Text style={[S.sendBtnLabel, !canSendAnn && S.sendBtnLabelDisabled]}>↑</Text>}
                </SwapIn>
              </Pressable>
            </View>
          </>
        ) : (
          <View style={S.readOnlyNotice}>
            <Text style={S.readOnlyText}>Announcements are read-only for you.</Text>
            <Text style={S.readOnlyHint}>Mentors, and student leads who manage the schedule, can post here.</Text>
          </View>
        )}
      </View>
      </ComposerBar>

      {menuItem && (
        <AnnouncementMenu
          item={menuItem}
          anchor={menuAnchor}
          userId={userId}
          canManage={canPost}
          onClose={() => { setMenuItem(null); setMenuAnchor(null) }}
          onDelete={async () => { await deleteAnnouncement(menuItem.id); setMenuItem(null); setMenuAnchor(null) }}
          onEdit={() => { const target = menuItem; setMenuItem(null); setMenuAnchor(null); startEditAnn(target) }}
        />
      )}
    </>
  )
}

// Standardized to match the shared 3-dot popover style used by Scouting
// Data's EntryMenu, Ideas' CommentMenu, and Chat's MessageMenu — anchored via
// measureInWindow, root-level Modal, Panel surface, hover-highlight rows with
// a hairline divider, destructive red only on hover. Local implementation
// (not imported from those), per the "separate implementations, shared style
// only" convention documented in CLAUDE.md. Edit no longer opens a form here —
// it just closes the popover and hands off to AnnouncementCard's inline
// editor (see EDIT_TEXTAREA/EDIT_CHIP_BTN above), matching Ideas' CommentRow.
function AnnMenuItem({ label, onPress, last, destructive }: { label: string; onPress: () => void; last?: boolean; destructive?: boolean }) {
  const [hovered, setHovered] = useState(false)
  const color = destructive && hovered ? DANGER : cv('var(--fg)', FG)
  return (
    <Pressable
      onPress={(e: any) => { e.stopPropagation?.(); onPress() }}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{
        paddingVertical: 10, paddingHorizontal: 14,
        borderBottomWidth: last ? 0 : 1, borderBottomColor: cv('var(--border)', BORDER) as any,
        backgroundColor: hovered ? cv('var(--panel-raised)', theme.colors.surfaceAlt) as any : 'transparent',
      }}
    >
      <Text style={{ fontFamily: SANS, fontSize: 13, color: color as any }}>{label}</Text>
    </Pressable>
  )
}

type AnnMenuProps = {
  item: AnnouncementItem
  anchor: { top: number; right: number } | null
  userId: string | null
  canManage: boolean
  onClose: () => void
  onDelete: () => void
  onEdit: () => void
}

function AnnouncementMenu({ item, anchor, userId, canManage, onClose, onDelete, onEdit }: AnnMenuProps) {
  const isOwn = item.author_id === userId
  const canEdit = isOwn || canManage
  const canDelete = isOwn || canManage

  return (
    <MotionModal visible kind="pop" onRequestClose={onClose}>
      <Pressable style={{ flex: 1 }} onPress={onClose}>
        {anchor && (
          // Grows out of the ⋯ above its top-right corner (Group 3, B10-B12).
          <View {...({ dataSet: { pop: '1' } } as object)} style={{ position: 'absolute', top: anchor.top, right: anchor.right, minWidth: 150, transformOrigin: 'top right' }}>
            <Panel bodyStyle={{ padding: 10 }}>
              {canEdit && <AnnMenuItem label="Edit" onPress={onEdit} last={!canDelete} />}
              {canDelete && <AnnMenuItem label="Delete" onPress={onDelete} last destructive />}
            </Panel>
          </View>
        )}
      </Pressable>
    </MotionModal>
  )
}

const ANN_PINNED_WINDOW_MS = 48 * 3_600_000  // matches announcement_dismissals' 48h pinned window
const ANN_CARD_GAP = 20  // double the ~18px gap between chat message groups — each card is standalone
// Shared wire geometry — standard chat rows only; announcements dropped the wire
// entirely in favor of standalone Panel cards (see AnnouncementCard below).
const WIRE_NODE_CENTER = 21
const CHAT_AVATAR_SIZE = 22  // matches the existing InitialsChip footprint

function PinnedChip() {
  return (
    <View style={S.pinnedChip}>
      <StatusLED on color={cv('var(--live)', LIVE)} offColor={BORDER_STR} size={6} pulse />
      <Text style={S.pinnedChipLabel}>PINNED</Text>
    </View>
  )
}

type AnnCardProps = {
  item: AnnouncementItem
  poll: PollRow | null
  pollVotes: PollVoteRow[]
  isMentorForPoll: boolean
  userIdForPoll: string | null
  onVote: (poll: PollRow, optionIndex: number) => void
  onClosePoll: (pollId: string) => void
  isLast: boolean
  dismissed: boolean
  highlighted: boolean
  userId: string | null
  canManage: boolean
  onOpenMenu: (item: AnnouncementItem, anchor: { top: number; right: number }) => void
  onDismiss: () => void
  editing: boolean
  draft: string
  savingEdit: boolean
  editError: string | null
  onChangeDraft: (text: string) => void
  onCancelEdit: () => void
  onSaveEdit: () => void
}

// Bulletin/broadcast treatment — each announcement is a standalone Panel card, not
// a chat bubble. No wire, no avatar: the team is broadcasting, not a person chatting.
function AnnouncementCard({
  item, isLast, dismissed, highlighted, userId, canManage, onOpenMenu, onDismiss,
  editing, draft, savingEdit, editError, onChangeDraft, onCancelEdit, onSaveEdit,
  poll, pollVotes, isMentorForPoll, userIdForPoll, onVote, onClosePoll,
}: AnnCardProps) {
  const p = item.profiles
  const name = p
    ? (p.first_name
      ? [p.first_name, p.last_name ? `${p.last_name.charAt(0)}.` : null].filter(Boolean).join(' ')
      : p.display_name)
    // No profile: the author's account was deleted (migration 143) or the
    // profile is not readable. The announcement itself stays with the team.
    : FORMER_MEMBER
  const time = fmtMessageTime(item.created_at)
  const isRecent = Date.now() - new Date(item.created_at).getTime() < ANN_PINNED_WINDOW_MS
  const isPinned = isRecent && !dismissed
  const isOwn = item.author_id === userId
  const showDots = isOwn || canManage
  const anchorRef = useRef<ViewRef_View>(null)
  function openMenuAt() {
    anchorRef.current?.measureInWindow((x, y, width, height) => {
      onOpenMenu(item, { top: y + height + 4, right: Dimensions.get('window').width - (x + width) })
    })
  }

  // Clicking away while editing — another post's compose box, another
  // message's 3 dots, anything outside this edit box — cancels the edit (no
  // save) AND still performs whatever was actually clicked, in one click.
  // Same mousedown-without-stopPropagation approach as MessageBubble's
  // outside-click handling.
  const editBoxRef = useRef<ViewRef_View>(null)
  useEffect(() => {
    if (!IS_WEB || !editing) return
    function handleOutside(e: MouseEvent) {
      const node = editBoxRef.current as unknown as HTMLElement | null
      if (node && e.target instanceof Node && !node.contains(e.target)) onCancelEdit()
    }
    document.addEventListener('mousedown', handleOutside, true)
    return () => document.removeEventListener('mousedown', handleOutside, true)
  }, [editing, onCancelEdit])

  // Highlight appears instantly (deep-link arrival), holds for the caller's
  // wait window, then fades out over 1s — rather than popping off abruptly.
  const highlightAnim = useRef(new Animated.Value(highlighted ? 1 : 0)).current
  const wasHighlighted = useRef(highlighted)
  useEffect(() => {
    if (highlighted && !wasHighlighted.current) {
      highlightAnim.setValue(1)
    } else if (!highlighted && wasHighlighted.current) {
      Animated.timing(highlightAnim, { toValue: 0, duration: 1000, useNativeDriver: true }).start()
    }
    wasHighlighted.current = highlighted
  }, [highlighted, highlightAnim])

  return (
    <View style={{ position: 'relative', marginBottom: isLast ? 0 : ANN_CARD_GAP }}>
      <Panel bodyStyle={{ padding: 16 }}>
        <View style={S.annCardHeader}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
            <Text style={S.annAuthor} numberOfLines={1}>{name}</Text>
            {isPinned && <PinnedChip />}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 0 }}>
            <Text style={S.annTime}>{time}</Text>
            {showDots && (
              <View ref={anchorRef}>
                {/* Outer Pressable is the real 44px hit target; the inner
                    View keeps the visible bordered chip at its designed
                    22x22 size — hitSlop doesn't expand the actual clickable
                    box on web, so this has to be genuine nested boxes. */}
                <Pressable
                  onPress={openMenuAt}
                  style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
                >
                  <View style={S.annCardDots} pointerEvents="none">
                    <Text style={S.dotsBtnLabel}>⋯</Text>
                  </View>
                </Pressable>
              </View>
            )}
          </View>
        </View>

        {editing ? (
          <View ref={editBoxRef} style={{ gap: 8 }}>
            <TextInput
              style={[
                EDIT_TEXTAREA,
                {
                  backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
                  borderColor: cv('var(--border)', BORDER) as any,
                },
                IS_WEB && ({ outline: 'none', resize: 'none', width: '100%' } as any),
              ]}
              value={draft}
              onChangeText={onChangeDraft}
              multiline
              autoFocus
              maxLength={2000}
            />
            {!!editError && <Text style={S.errorText}>{editError}</Text>}
            <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
              <Pressable style={({ pressed }) => [EDIT_CHIP_BTN, { opacity: pressed ? 0.7 : 1 }]} onPress={onCancelEdit}>
                <Text style={EDIT_CHIP_LABEL}>CANCEL</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [EDIT_CHIP_BTN, { opacity: (pressed || savingEdit || !draft.trim()) ? 0.7 : 1 }]}
                onPress={onSaveEdit}
                disabled={savingEdit || !draft.trim()}
              >
                <Text style={EDIT_CHIP_LABEL}>{savingEdit ? 'SAVING…' : 'SAVE'}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          // Owner, 2026-11-13: a poll is posted once, as the poll. When the
          // announcement's text is only the poll question, the card shows
          // the poll alone.
          !(poll && item.body.trim() === poll.question.trim()) && (
            <Text style={[S.annCardBody, !isPinned && S.annCardBodyMuted]}>{item.body}</Text>
          )
        )}

        {/* Poll renders below the body, inside the same card — it belongs to
            the announcement, not beside it. While editing, it stays visible
            but dimmed/blurred with an overlay label rather than disappearing
            — a poll is never itself editable (only the text body is), so
            hiding it read as though the poll had been removed. */}
        {!!poll && (
          editing ? (
            <View style={{ position: 'relative' }}>
              <View
                pointerEvents="none"
                style={(IS_WEB ? { opacity: 0.35, filter: 'blur(2px)' } : { opacity: 0.35 }) as any}
              >
                <PollCard
                  poll={poll}
                  votes={pollVotes}
                  userId={userIdForPoll}
                  canClose={false}
                  onVote={() => {}}
                  onClose={() => {}}
                />
              </View>
              <View pointerEvents="none" style={S.pollEditOverlay}>
                <Text style={S.pollEditOverlayLabel}>Poll cannot be edited</Text>
              </View>
            </View>
          ) : (
            <PollCard
              poll={poll}
              votes={pollVotes}
              userId={userIdForPoll}
              canClose={isMentorForPoll || poll.created_by === userIdForPoll}
              onVote={i => onVote(poll, i)}
              onClose={() => onClosePoll(poll.id)}
            />
          )
        )}

      </Panel>
      {/* Panel's own background is CSS `!important` on web (the elevation-system
          lock), so a highlighted state can't be shown by overriding it — this
          overlay sibling sits on top instead, matching the Panel's exact box.
          Always mounted (not conditional on `highlighted`) so the fade-out has
          something to animate instead of popping off instantly. */}
      <Animated.View pointerEvents="none" style={{
        position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
        backgroundColor: LIVE_10, borderWidth: 1, borderRadius: theme.radius.panel, borderColor: LIVE_40,
        opacity: highlightAnim,
      }} />
    </View>
  )
}

// ── Announcement skeleton — matches the standalone-card shape ─────────────────

function SkeletonAnnouncementList() {
  const rows = [
    { w1: '92%', w2: '58%' },
    { w1: '75%', w2: null },
    { w1: '88%', w2: '40%' },
  ]
  return (
    <View style={{ paddingHorizontal: 16, paddingTop: 4 }}>
      {rows.map((r, i) => (
        <Panel key={i} style={{ marginBottom: i === rows.length - 1 ? 0 : ANN_CARD_GAP }} bodyStyle={{ padding: 16 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10 }}>
            <View style={{ height: 14, borderRadius: theme.radius.tag, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, width: 110 }} />
            <View style={{ height: 11, borderRadius: theme.radius.tag, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, width: 48 }} />
          </View>
          <View style={{ gap: 6 }}>
            <View style={{ height: 16, borderRadius: theme.radius.tag, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, width: r.w1 as any }} />
            {r.w2 && <View style={{ height: 16, borderRadius: theme.radius.tag, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, width: r.w2 as any }} />}
          </View>
        </Panel>
      ))}
    </View>
  )
}

// ── Small shared sub-components ───────────────────────────────────────────────

// Sits on the wire node — thin wrapper around the shared <Avatar> that adds
// the own-message identity border color (steel blue) chat has always used.
function MessageAvatar({
  isOwn, userId, displayName,
}: {
  isOwn: boolean
  userId: string
  displayName: string
}) {
  return (
    <Avatar
      userId={userId}
      displayName={displayName}
      size={CHAT_AVATAR_SIZE}
      borderColor={isOwn ? STEEL_BLUE : BORDER_STR}
    />
  )
}

function PersonIcon({ color, size }: { color: string; size: number }) {
  if (Platform.OS === 'web') {
    const sz = size
    return (
      // @ts-ignore
      <svg width={sz} height={sz} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
        {/* @ts-ignore */}
        <circle cx="10" cy="7" r="3.5" stroke={color} strokeWidth="1.5" />
        {/* @ts-ignore */}
        <path d="M3 19c0-3.866 3.134-7 7-7s7 3.134 7 7" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    )
  }
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: size * 0.42, height: size * 0.42, borderRadius: size * 0.21, borderWidth: 1.5, borderColor: color, marginBottom: 1 }} /> // drawn icon
      <View style={{ width: size * 0.72, height: size * 0.36, borderTopLeftRadius: size * 0.36, borderTopRightRadius: size * 0.36, borderWidth: 1.5, borderColor: color, borderBottomWidth: 0 }} /> // drawn icon
    </View>
  )
}

function TrashIcon({ color, size }: { color: string; size: number }) {
  if (Platform.OS === 'web') {
    const sz = size
    return (
      // @ts-ignore
      <svg width={sz} height={sz} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
        {/* @ts-ignore */}
        <path d="M4 6h12M8 6V4.5A1.5 1.5 0 019.5 3h1A1.5 1.5 0 0112 4.5V6" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        {/* @ts-ignore */}
        <path d="M5.5 6.5l.7 9.7A1.5 1.5 0 007.7 17.6h4.6a1.5 1.5 0 001.5-1.4l.7-9.7" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        {/* @ts-ignore */}
        <path d="M8.3 9.3v5M11.7 9.3v5" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    )
  }
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: size * 0.28, height: size * 0.14, backgroundColor: color, borderTopLeftRadius: 1, borderTopRightRadius: 1, marginBottom: 1 }} /> // drawn icon
      <View style={{ width: size * 0.62, height: 1.5, backgroundColor: color, marginBottom: 1 }} />
      <View style={{ width: size * 0.5, height: size * 0.48, borderWidth: 1.5, borderColor: color, borderTopWidth: 0, borderBottomLeftRadius: 2, borderBottomRightRadius: 2 }} /> // drawn icon
    </View>
  )
}

// ── Message actions menu ──────────────────────────────────────────────────────

// ── Attachment card ───────────────────────────────────────────────────────────

function AttachmentCard({ attachment, fileId }: { attachment: MessageAttachment; fileId: string }) {
  const [downloading, setDownloading] = useState(false)

  async function handleDownload() {
    setDownloading(true)
    try {
      const url = await getTeamFileLink(fileId)
      if (Platform.OS === 'web') {
        // no-store: the browser keeps no copy that could open after access ends.
        const res  = await fetch(url, { cache: 'no-store' })
        const blob = await res.blob()
        const obj  = URL.createObjectURL(blob)
        const a    = document.createElement('a')
        a.href     = obj
        a.download = attachment.filename
        a.click()
        URL.revokeObjectURL(obj)
      } else {
        await Linking.openURL(url)
      }
    } catch { /* silent — user can retry */ }
    setDownloading(false)
  }

  return (
    <View style={S.attachmentCard}>
      <View style={S.attachmentInfo}>
        <Text style={S.attachmentFilename} numberOfLines={1}>{attachment.filename}</Text>
        <Text style={S.attachmentSize}>{formatSize(attachment.size_bytes)}</Text>
      </View>
      <Pressable style={S.downloadBtn} onPress={handleDownload} disabled={downloading}>
        <Text style={S.downloadBtnLabel}>{downloading ? '…' : '↓'}</Text>
      </Pressable>
    </View>
  )
}

// ── Message hover toolbar + menu — local to this screen (see CLAUDE.md: no
// shared cross-surface context-menu component; only the visual style —
// Panel surface, hairlines, hover-lighten, destructive-red-on-hover-only —
// is shared by convention). Discord-style split: reactions are directly-
// clickable buttons in a floating bar above the message (not a dropdown);
// Reply/Edit/Unsend live in a separate small panel behind ⋯. ──────────────

type QuickReaction = { emoji: string; active: boolean; onPress: () => void }

// top: -16 gives a 50/50 split — the toolbar (32px tall: 26px buttons + 3px
// padding top/bottom) straddles the row boundary, half covering this
// message's top and half covering the message above. Reversible: the prior
// value was `top: -34` (toolbar sat fully above this message, ~2px clear of
// its top edge, none of the message above) — restore that single number to
// revert this half of the change.
const REACTION_BUBBLE_TOP = -16
function MessageHoverToolbar({ reactions, onOpenMenu, innerRef }: { reactions: QuickReaction[]; onOpenMenu: () => void; innerRef: RefObject<ViewRef_View | null> }) {
  return (
    <View ref={innerRef} style={{
      position: 'absolute', top: REACTION_BUBBLE_TOP, right: 4, zIndex: 5,
      flexDirection: 'row', alignItems: 'center', gap: 2,
      backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any, borderWidth: 1, borderColor: BORDER,
      borderRadius: theme.radius.tag, padding: 3,
    }}>
      {reactions.map((r) => (
        <Pressable
          key={r.emoji}
          onPress={(e: any) => { e.stopPropagation?.(); r.onPress() }}
          style={{
            width: 26, height: 26, borderRadius: theme.radius.tag, alignItems: 'center', justifyContent: 'center',
            backgroundColor: r.active ? cv('var(--live-10)', LIVE_10) as any : 'transparent',
          }}
        >
          <Text style={{ fontSize: 14 }}>{r.emoji}</Text>
        </Pressable>
      ))}
      <View style={{ width: 1, height: 18, backgroundColor: cv('var(--border)', BORDER) as any, marginHorizontal: 2 }} />
      <Pressable
        onPress={(e: any) => { e.stopPropagation?.(); onOpenMenu() }}
        hitSlop={6}
        style={{ width: 26, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: theme.radius.tag }}
      >
        <Text style={S.dotsBtnLabel}>⋯</Text>
      </Pressable>
    </View>
  )
}

function MessageMenuItem({ label, onPress, last, destructive }: { label: string; onPress: () => void; last?: boolean; destructive?: boolean }) {
  const [hovered, setHovered] = useState(false)
  const color = destructive && hovered ? DANGER : cv('var(--fg)', FG)
  return (
    <Pressable
      onPress={(e: any) => { e.stopPropagation?.(); onPress() }}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{
        paddingVertical: 10, paddingHorizontal: 14,
        borderBottomWidth: last ? 0 : 1, borderBottomColor: cv('var(--border)', BORDER) as any,
        backgroundColor: hovered ? cv('var(--panel-raised)', theme.colors.surfaceAlt) as any : 'transparent',
      }}
    >
      <Text style={{ fontFamily: SANS, fontSize: 13, color: color as any }}>{label}</Text>
    </Pressable>
  )
}

// Text actions only — no reactions (those live in MessageHoverToolbar above).
//
// Web: renders through a real DOM portal (createPortal), not RN Web's
// <Modal> — Modal's own ModalContent wrapper hardcodes
// position:fixed/inset:0 with no pointerEvents:'none' escape hatch (checked
// in react-native-web's source; there's no prop to change it), so it always
// intercepts clicks across the ENTIRE screen regardless of what's rendered
// inside it. That made "click the back button (or another message, or an
// emoji) while the menu is open" cost two clicks: one dismisses the menu
// (swallowed by Modal's wrapper), a second actually does the thing. The
// portal's own wrapper is pointerEvents:'none' with only the popover panel
// itself opted back in via pointerEvents:'auto', so clicks everywhere else
// fall straight through to their real target — combined with the
// mousedown-outside listener below (which also never calls
// preventDefault/stopPropagation), dismiss-and-act happens in one click.
// Native keeps the original <Modal> approach — no equivalent click-through
// expectation there, and Modal's stacking guarantee is still exactly what's
// wanted for "never painted under a sibling message."
function MessageMenu({ anchor, onReply, canEdit, onEdit, isOwn, onUnsend, onClose }: {
  anchor: { top: number; right: number } | null
  onReply: () => void
  canEdit: boolean; onEdit: () => void
  isOwn: boolean; onUnsend: () => void
  onClose: () => void
}) {
  useCloseOnRouteChange(true, onClose)
  const panelRef = useRef<ViewRef_View>(null)
  const layerRef = useGhostExitRef()
  useEffect(() => {
    if (!IS_WEB) return
    function handleOutside(e: MouseEvent) {
      const node = panelRef.current as unknown as HTMLElement | null
      if (node && e.target instanceof Node && !node.contains(e.target)) onClose()
    }
    document.addEventListener('mousedown', handleOutside, true)
    return () => document.removeEventListener('mousedown', handleOutside, true)
  }, [onClose])

  if (!anchor) return null

  const panel = (
    <View ref={panelRef} {...({ dataSet: { pop: '1' } } as object)} style={{ position: 'absolute', top: anchor.top, right: anchor.right, minWidth: 150, transformOrigin: 'top right' }}>
      <Panel bodyStyle={{ padding: 10 }}>
        <MessageMenuItem label="Reply" onPress={onReply} last={!canEdit && !isOwn} />
        {canEdit && <MessageMenuItem label="Edit" onPress={onEdit} last={!isOwn} />}
        {isOwn && <MessageMenuItem label="Unsend" onPress={onUnsend} last destructive />}
      </Panel>
    </View>
  )

  if (IS_WEB && ReactDOM) {
    return ReactDOM.createPortal(
      createElement(
        'div',
        { ref: layerRef, 'data-layer': 'pop', 'data-state': 'in', style: { position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: Z.overlay } },
        createElement('div', { style: { pointerEvents: 'auto' } }, panel),
      ),
      document.body,
    )
  }

  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose}>
      {panel}
    </Modal>
  )
}

// ── Message bubble ────────────────────────────────────────────────────────────

type ProfileFields = ProfileEntry

function msgDisplayName(p: ProfileFields | null | undefined): string {
  if (p === undefined) return ''
  if (!p) return FORMER_MEMBER
  if (p.first_name) {
    const parts = [p.first_name, p.last_name ? `${p.last_name.charAt(0)}.` : null].filter(Boolean)
    return parts.join(' ')
  }
  return p.display_name
}

function snippetize(body: string): string {
  const line = body.split('\n')[0].trim()
  return line.length > 60 ? line.slice(0, 60) + ' …' : line
}

type BubbleProps = {
  message: Message
  prevMessage: Message | null
  isFirst: boolean
  isLast: boolean
  reactions: ReactionGroup[]
  onToggleReaction: (emoji: string) => void
  onReply: () => void
  onUnsend: () => void
  onScrollToMessage: (id: string) => void
  replyRefMap: Record<string, NonNullable<ReplyRef>>
  highlighted: boolean
  profilesMap: ProfilesMap
  currentUserId: string | null
  editing: boolean
  anyEditing: boolean
  messageDraft: string
  savingEdit: boolean
  editError: string | null
  onStartEdit?: () => void
  onCancelEdit: () => void
  onChangeDraft: (text: string) => void
  onSaveEdit: () => void
  menuOpen: boolean
  onOpenMenu: () => void
  onCloseMenu: () => void
}

// Standard channel rows — same wire/node treatment and font sizing as the
// announcements broadcast view (WIRE_NODE_CENTER, annAuthor/annTime/annBody),
// adapted for grouping: only group-leader rows (showAuthor) get a node; the
// wire otherwise runs as a plain continuous segment through continuation rows.
// Greyed placeholder for an optimistic send, with its status line beneath.
// A failed send is tappable to retry; a sending one is not.
function PendingWrap({ pending, onRetry, children }: {
  pending?: { state: 'sending' | 'failed' }
  onRetry: () => void
  children: ReactNode
}) {
  if (!pending) return <>{children}</>
  const failed = pending.state === 'failed'
  return (
    <View style={{ opacity: failed ? 0.6 : 0.5 }}>
      {children}
      <Pressable
        onPress={failed ? onRetry : undefined}
        disabled={!failed}
        style={{ alignSelf: 'flex-end', paddingHorizontal: 16, paddingBottom: 6 }}
      >
        <Text style={{ fontFamily: MONO, fontSize: 11, letterSpacing: 0.5, color: failed ? cv('var(--danger)', theme.colors.danger) as any : cv('var(--muted)', theme.colors.textMid) as any }}>
          {failed ? 'NOT SENT - TAP TO RETRY' : 'SENDING...'}
        </Text>
      </Pressable>
    </View>
  )
}

function MessageBubble({
  message, prevMessage, isFirst, isLast, reactions, onToggleReaction, onReply, onUnsend, onScrollToMessage,
  replyRefMap, highlighted, profilesMap, currentUserId,
  editing, anyEditing, messageDraft, savingEdit, editError, onStartEdit, onCancelEdit, onChangeDraft, onSaveEdit,
  menuOpen, onOpenMenu, onCloseMenu,
}: BubbleProps) {
  // Reveal gesture for the hover toolbar + ⋯ menu: web hover shows it; native
  // has no hover, so long-press reveals it instead, and a subsequent tap on
  // the bubble hides it again (there's no natural "un-hover" on touch).
  const [revealed, setRevealed] = useState(false)

  // Auto-grow the edit textarea to the full message height instead of
  // scrolling/clipping. Two prior attempts at this both read the real DOM
  // textarea's scrollHeight (via onContentSizeChange, then via a manual
  // ref + requestAnimationFrame remeasure) and both still under-sized —
  // scrollHeight against a <textarea> turned out unreliable here regardless
  // of timing. This measures a different way entirely: an invisible shadow
  // Text, styled identically (same EDIT_TEXTAREA font/padding/border, same
  // width), rendered with the same draft content. RN's onLayout — the same
  // cross-platform layout event every screen already uses, not a web-only
  // DOM API — reports that Text's real wrapped height directly from the
  // layout engine, with no scrollHeight/ref involved at all. That height is
  // then applied to the actual (real, interactive) textarea below it.
  const [editBoxHeight, setEditBoxHeight] = useState<number | undefined>(undefined)
  useEffect(() => {
    if (!editing) setEditBoxHeight(undefined)
  }, [editing])

  // Clicking away while editing — the back button, another message, an
  // emoji, anything outside the edit box — cancels the edit (no save) AND
  // still performs whatever was actually clicked, in one click. Same
  // mousedown-without-stopPropagation approach as MessageMenu's outside-click
  // handling above: we never preventDefault/stopPropagation, so the same
  // physical click goes on to hit its real target right after we cancel.
  const editBoxRef = useRef<ViewRef_View>(null)
  useEffect(() => {
    if (!IS_WEB || !editing) return
    function handleOutside(e: MouseEvent) {
      const node = editBoxRef.current as unknown as HTMLElement | null
      if (node && e.target instanceof Node && !node.contains(e.target)) onCancelEdit()
    }
    document.addEventListener('mousedown', handleOutside, true)
    return () => document.removeEventListener('mousedown', handleOutside, true)
  }, [editing, onCancelEdit])

  // The reply-jump flash and hover-tint share one backgroundColor/transitionDuration
  // pair, but they want different speeds. `highlighted` flips straight to false when
  // the flash ends, which would also flip transitionDuration to the fast hover value
  // mid-fade-out. highlightFading stays true for one extra beat so the slow duration
  // covers the entire fade-out, not just the fade-in.
  const [highlightFading, setHighlightFading] = useState(false)
  useEffect(() => {
    if (highlighted) { setHighlightFading(true); return }
    const t = setTimeout(() => setHighlightFading(false), 750)
    return () => clearTimeout(t)
  }, [highlighted])

  const p: ProfileFields | null | undefined =
    message.author_id === null ? null :
    message.author_id in profilesMap ? profilesMap[message.author_id] : undefined

  const authorDisplay = msgDisplayName(p)

  // p === null: the author's account was deleted. The message stays with the
  // team (migration 145) and is credited to "Former member". Only an author
  // whose profile has not loaded yet (undefined) hides the header.
  const showAuthor = p !== undefined && !!authorDisplay && (
    !prevMessage || prevMessage.author_id !== message.author_id
  )

  const time = fmtMessageTime(message.created_at)

  const attachment = !message.deleted && message.attachment_id !== null
    ? (message.team_files as unknown as MessageAttachment | null)
    : null

  const replyToId = message.reply_to_id
  const isDirectReply    = !message.deleted && replyToId !== null && prevMessage?.id === replyToId
  const isSeparatedReply = !message.deleted && replyToId !== null && prevMessage?.id !== replyToId
  const replyRef: ReplyRef = replyToId !== null ? (replyRefMap[replyToId] ?? null) : null

  const isOwn = !!currentUserId && message.author_id === currentUserId

  // While a DIFFERENT message is being edited, other rows shouldn't light up
  // on hover — keeps attention on the one row actually being edited instead
  // of every row you pass over on the way there. The row currently being
  // edited is exempt (anyEditing && !editing, not just anyEditing).
  const hoverSuppressed = anyEditing && !editing
  useEffect(() => {
    if (hoverSuppressed) setRevealed(false)
  }, [hoverSuppressed])

  const hoverProps = Platform.OS === 'web' && !hoverSuppressed
    ? { onMouseEnter: () => setRevealed(true), onMouseLeave: () => setRevealed(false) }
    : {}

  const anchorRef = useRef<ViewRef_View>(null)
  const toolbarRef = useRef<ViewRef_View>(null)
  const [menuAnchor, setMenuAnchor] = useState<{ top: number; right: number } | null>(null)

  // Anchored to the reaction toolbar (toolbarRef), not the message content
  // (anchorRef) — the popover now attaches directly beneath the reaction
  // bubble and floats over the message rather than pushing in below it.
  // Reversible: swap `toolbarRef.current ?? anchorRef.current` back to plain
  // `anchorRef.current` to restore the old "beneath the whole message"
  // placement (anchorRef itself is left in place, still measuring the
  // message content box, specifically so that revert is a one-line change).
  function openMenuAt() {
    const target = toolbarRef.current ?? anchorRef.current
    target?.measureInWindow((x, y, width, height) => {
      setMenuAnchor({ top: y + height + 4, right: Dimensions.get('window').width - (x + width) })
    })
    onOpenMenu()
  }

  // No toolbar/menu at all for deleted or currently-editing messages —
  // nothing to react to, reply to meaningfully quote, or edit a second time.
  const canInteract = !message.deleted && !editing
  const quickReactions: QuickReaction[] = REACTIONS.map((emoji) => ({
    emoji,
    active: reactions.find((r) => r.emoji === emoji)?.by_me ?? false,
    onPress: () => onToggleReaction(emoji),
  }))

  return (
    <View style={[
      S.chatRow,
      revealed    ? { backgroundColor: SURFACE_ALT_HOVER } : null,
      highlighted ? { backgroundColor: LIVE_10 } : null,
      // While editing: a flat, static grey (same token as the left nav —
      // colors.surface / --panel) instead of the transient hover tint above,
      // so the row doesn't flicker between "hovered" and "not" while you're
      // actively editing it. Placed last so it wins over both. Note: if this
      // grey is disliked, the requested fallback is plain black — swap
      // `cv('var(--panel)', SURFACE)` for `cv('var(--bg)', BG)` to revert to
      // the row's normal (unstyled) black background instead.
      editing ? { backgroundColor: cv('var(--panel)', SURFACE) as any } : null,
      IS_WEB ? ({
        transitionProperty: 'background-color',
        // Hover fades in/out fast (snappy on enter/exit); the reply-jump
        // highlight keeps its slower, more noticeable fade — including its
        // own fade-out, via highlightFading (see above).
        transitionDuration: (highlighted || highlightFading) ? '700ms' : '120ms',
        transitionTimingFunction: 'ease-out',
      } as any) : null,
    ]} {...(hoverProps as any)}>

      {/* Wire column — continuous 1px line; node/avatar only on group-leader rows */}
      <View style={S.wireCol}>
        {showAuthor ? (
          <>
            {!isFirst && <View style={[S.wireSeg, { top: 0, height: WIRE_NODE_CENTER }]} />}
            {!isLast && <View style={[S.wireSeg, { top: WIRE_NODE_CENTER, bottom: 0 }]} />}
            <View style={{ position: 'absolute', top: WIRE_NODE_CENTER - CHAT_AVATAR_SIZE / 2 }}>
              <MessageAvatar
                isOwn={isOwn}
                userId={message.author_id ?? ''}
                displayName={authorDisplay}
              />
            </View>
          </>
        ) : (
          <View style={[S.wireSeg, { top: 0, bottom: 0 }]} />
        )}
      </View>

      <Pressable
        ref={anchorRef}
        style={showAuthor ? S.chatContentLeader : S.chatContentContinuation}
        onPress={() => { if (!IS_WEB && revealed) setRevealed(false) }}
        onLongPress={() => { if (!IS_WEB && canInteract && !hoverSuppressed) setRevealed(true) }}
      >
        {showAuthor && (
          <View style={S.annHeaderRow}>
            <Text style={S.annAuthor}>{authorDisplay}</Text>
            <Text style={S.annTime}>{time}</Text>
          </View>
        )}

        {/* Reply quote — shown for ALL reply messages (direct or separated) */}
        {replyToId !== null && replyRef?.id && (
          <Pressable style={S.replyQuote} onPress={() => onScrollToMessage(replyToId!)}>
            <Text style={S.replyQuoteLabel} numberOfLines={1}>
              {'↩ Replying To '}
              {replyRef.author_id
                ? (msgDisplayName(replyRef.author_id in profilesMap ? profilesMap[replyRef.author_id] : undefined) || '…')
                : FORMER_MEMBER}
            </Text>
            <Text style={S.replyQuoteBody} numberOfLines={2}>
              {replyRef.deleted
                ? '[deleted]'
                : replyRef.body
                  ? snippetize(replyRef.body)
                  : '[attachment]'}
            </Text>
          </Pressable>
        )}

        {message.deleted ? (
          <Text style={S.bubbleBodyDeleted}>[message deleted]</Text>
        ) : editing ? (
          <View ref={editBoxRef} style={{ gap: 8 }}>
            <View style={{ position: 'relative' }}>
              <TextInput
                style={[
                  EDIT_TEXTAREA,
                  {
                    backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
                    borderColor: cv('var(--border)', BORDER) as any,
                  },
                  editBoxHeight !== undefined && { height: editBoxHeight },
                  // wordWrap matches RN Web's own Text component default (see
                  // node_modules/react-native-web Text base style) — a plain
                  // <textarea> has no such default, so a long run with no
                  // spaces (the actual repro messages: one unbroken "word"
                  // each) doesn't wrap at all and renders as one very wide
                  // line — without this it'd overflow/clip regardless of how
                  // tall the box is measured.
                  IS_WEB && ({ outline: 'none', resize: 'none', width: '100%', overflow: 'hidden', wordWrap: 'break-word' } as any),
                ]}
                value={messageDraft}
                onChangeText={onChangeDraft}
                multiline
                autoFocus
                maxLength={2000}
              />
              {/* Invisible shadow copy, identically styled — its onLayout
                  reports the real wrapped height straight from the layout
                  engine, which is what actually drives editBoxHeight above.
                  pointerEvents none + opacity 0 keeps it out of the way of
                  both interaction and (for sighted users) the eye. */}
              <Text
                style={[
                  EDIT_TEXTAREA,
                  { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0, zIndex: -1 },
                ]}
                pointerEvents="none"
                onLayout={(e) => setEditBoxHeight(e.nativeEvent.layout.height)}
              >
                {messageDraft.length ? messageDraft : ' '}
              </Text>
            </View>
            {!!editError && <Text style={S.errorText}>{editError}</Text>}
            <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
              <Pressable style={({ pressed }) => [EDIT_CHIP_BTN, { opacity: pressed ? 0.7 : 1 }]} onPress={onCancelEdit}>
                <Text style={EDIT_CHIP_LABEL}>CANCEL</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [EDIT_CHIP_BTN, { opacity: (pressed || savingEdit || !messageDraft.trim()) ? 0.7 : 1 }]}
                onPress={onSaveEdit}
                disabled={savingEdit || !messageDraft.trim()}
              >
                <Text style={EDIT_CHIP_LABEL}>{savingEdit ? 'SAVING…' : 'SAVE'}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <>
            {!!message.body && (
              <Text style={S.annBody}>
                {message.body}
                {message.edited && <Text style={S.bubbleEditedTag}>{'  (edited)'}</Text>}
              </Text>
            )}
            {attachment && message.attachment_id && <AttachmentCard attachment={attachment} fileId={message.attachment_id} />}
          </>
        )}

        {reactions.length > 0 && (
          <View style={S.bubbleReactionRow}>
            {reactions.map((r) => (
              <Pressable
                key={r.emoji}
                style={[S.bubbleReactionChip, r.by_me && S.bubbleReactionChipActive]}
                onPress={() => onToggleReaction(r.emoji)}
              >
                <Text style={S.bubbleReactionEmoji}>{r.emoji}</Text>
                <Text style={[S.bubbleReactionCount, r.by_me && S.bubbleReactionCountActive]}>
                  {r.count}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
      </Pressable>

      {/* menuOpen keeps the toolbar visible even if a real mouseleave fires on
          the row while the cursor is over the popover (portaled outside the
          row's DOM subtree, so it doesn't count as "still hovering the row")
          — matches Scouting Data's EntryCard `hovered || menuOpen` pattern. */}
      {canInteract && (revealed || menuOpen) && (
        <MessageHoverToolbar reactions={quickReactions} onOpenMenu={openMenuAt} innerRef={toolbarRef} />
      )}

      {menuOpen && (
        <MessageMenu
          anchor={menuAnchor}
          // Web hover is mouse-driven (onMouseEnter/onMouseLeave on the row) —
          // clicking an action inside the popover doesn't itself move the
          // mouse, so `revealed` never gets a leave event on its own. Reset it
          // explicitly everywhere the popover can close — on every action
          // (Reply/Edit/Unsend) AND on click-away dismiss below — so the
          // toolbar never outlives the popover, instead of waiting on a real
          // mouseleave that may not come for a while (or at all, if the next
          // thing the user does is type rather than move the mouse).
          onReply={() => { onCloseMenu(); setRevealed(false); onReply() }}
          canEdit={isOwn && !!onStartEdit}
          onEdit={() => { onCloseMenu(); setRevealed(false); onStartEdit?.() }}
          isOwn={isOwn}
          onUnsend={() => { onCloseMenu(); setRevealed(false); onUnsend() }}
          onClose={() => { onCloseMenu(); setRevealed(false) }}
        />
      )}
    </View>
  )
}

// ── Members panel ─────────────────────────────────────────────────────────────

type MembersPanelProps = {
  members: ChannelMember[]
  nonMembers: TeamRosterEntry[]
  channelType: ChannelType | null
  isAdmin: boolean
  isMentor: boolean
  loading: boolean
  onClose: () => void
  onAddMembers: (ids: string[]) => Promise<void>
  onAddEveryone: () => Promise<void>
  onRemoveMember: (id: string) => Promise<void>
  onSetPermission: (id: string, permission: ChannelPermission) => Promise<void>
}

// Only a roster manager may make a student a channel lead of this channel
// (channel_members_permission_update RLS, migration 148). Adults are implicit
// members and never appear here.
function permissionOptions(targetRole: string, actorIsMentor: boolean): ChannelPermission[] {
  if (targetRole === 'student' && actorIsMentor) return ['read_only', 'messaging', 'channel_lead']
  return ['read_only', 'messaging']
}

function nextPermission(current: ChannelPermission, options: ChannelPermission[]): ChannelPermission {
  const idx = options.indexOf(current)
  return options[(idx + 1) % options.length]
}

const PERM_LABELS: Record<ChannelPermission, string> = {
  read_only:    'VIEW ONLY',
  messaging:    'CAN SEND',
  channel_lead: 'CHANNEL LEAD',
}

const AUTO_CHANNEL_LABELS: Record<NonNullable<ChannelType>, string> = {
  team:          'All team members',
  mentors:       'Mentors only',
  leads:         'Adults and student leads',
  standard:      '',
  announcements: 'All team members (read-only)',
}

// Bordered mono chip — "+ ADD MEMBER" / "ADD EVERYONE" / per-row "ADD".
// Reuses the exact recipe as EDIT_CHIP_BTN/EDIT_CHIP_LABEL (Cancel/Save on
// message + announcement edits) so every bordered instrument chip in this
// file shares one visual language — never a full-width blue bar.
function MemberActionChip({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [EDIT_CHIP_BTN, { opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }]}
    >
      <Text style={EDIT_CHIP_LABEL}>{label}</Text>
    </Pressable>
  )
}

// Removal ✕ chip (polish v2 destructive rule): neutral at rest; red border
// and red ✕ on hover, keyboard focus or press. Never filled.
function MemberRemoveChip({ onPress, disabled }: { onPress: () => void; disabled?: boolean }) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [pressing, setPressing] = useState(false)
  const lit = (hovered || focused || pressing) && !disabled
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPressIn={() => setPressing(true)}
      onPressOut={() => setPressing(false)}
      style={({ pressed }) => [
        S.memberRemoveChip,
        {
          borderColor: lit ? (cv('var(--danger)', DANGER) as any) : (cv('var(--border)', BORDER) as any),
          backgroundColor: 'transparent',
          opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
        },
      ]}
    >
      <Text style={[S.memberRemoveChipLabel, lit ? { color: cv('var(--danger)', DANGER) as any } : null]}>✕</Text>
    </Pressable>
  )
}

// Channel members panel — a right sidebar overlay, never a bottom sheet or
// modal sheet (see CLAUDE.md: "Channel member panels open as a right
// sidebar overlay, never a bottom sheet or modal. Bottom sheets are banned
// from the app entirely"). Slides in from the right edge over the message
// area (backdrop dims but never pushes/reflows the chat), closes via the ✕
// chip, backdrop click, or Escape. RN's Modal is kept (unlike MessageMenu's
// createPortal bypass) specifically because we WANT it to swallow clicks
// behind the backdrop — the whole point here is to block interaction with
// the dimmed chat while the panel is open.
function MembersPanel({ members, nonMembers, channelType, isAdmin, isMentor, loading, onClose, onAddMembers, onAddEveryone, onRemoveMember, onSetPermission }: MembersPanelProps) {
  useCloseOnRouteChange(true, onClose)
  const [working, setWorking]       = useState(false)
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [panelError, setPanelError] = useState<string | null>(null)
  const [showPicker, setShowPicker] = useState(false)
  const { currentTeamNumber } = useTeam()

  // Item 4 of the site walkthrough: every pre-populated (non-'standard')
  // channel_type is read-only here, not just mentors/leads/announcements.
  // 'team' used to be excluded — its members are real explicit
  // channel_members rows (lib/useChannelMembers.ts), unlike the purely
  // role-derived mentors/leads — but #team still holds every team member by
  // design, the same as the other three, so an admin curating it here (or
  // removing someone from it specifically) was an inconsistency with the
  // rest of the auto-channel treatment. Matches the outer component's own
  // (separately declared) isSystemChannel predicate.
  const isAutoChannel = channelType !== null && channelType !== 'standard'
  const isManageable  = isAdmin && !isAutoChannel

  const { width: windowWidth } = useSsrSafeWindowDimensions()
  const sidebarWidth = windowWidth < MEMBERS_BP ? windowWidth : MEMBERS_WIDTH

  // 0 = closed (off-screen right), 1 = open. Interpolated against the
  // current sidebarWidth rather than a fixed pixel offset so it still slides
  // fully off-screen at any viewport width (mobile full-width vs desktop
  // 320px). closing() plays the reverse before actually unmounting via
  // onClose, so the ✕ chip / backdrop / Escape all get the same slide-out.
  const openAnim = useRef(new Animated.Value(0)).current
  const reduceMotion = useReducedMotion()
  useEffect(() => {
    // Group 3 (B15): 220ms in, 176ms out (exits ~20% shorter); with reduced
    // motion it does not slide (duration 0).
    Animated.timing(openAnim, { toValue: 1, duration: reduceMotion ? 0 : MOTION.panelIn, easing: Easing.bezier(0.2, 0, 0, 1), useNativeDriver: !IS_WEB }).start()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAnim])

  function closeAnimated() {
    Animated.timing(openAnim, { toValue: 0, duration: reduceMotion ? 0 : MOTION.panelOut, easing: Easing.bezier(0.4, 0, 1, 1), useNativeDriver: !IS_WEB })
      .start(() => onClose())
  }

  // Escape closes, same as the backdrop / ✕ chip.
  useEffect(() => {
    if (!IS_WEB) return
    function handleKey(e: KeyboardEvent) { if (e.key === 'Escape') closeAnimated() }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [])

  async function run(fn: () => Promise<void>) {
    setWorking(true)
    setPanelError(null)
    try { await fn() } catch (e) { setPanelError(String(e).replace('Error: ', '')) }
    setWorking(false)
  }

  async function handleSetPermission(userId: string, permission: ChannelPermission) {
    setUpdatingId(userId)
    setPanelError(null)
    try { await onSetPermission(userId, permission) }
    catch (e) { setPanelError(String(e).replace('Error: ', '')) }
    setUpdatingId(null)
  }

  return (
    <Modal visible transparent animationType="none" onRequestClose={closeAnimated}>
      <View style={S.membersRoot}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.6)', opacity: openAnim }]}>
          <Pressable style={S.flex} onPress={closeAnimated} />
        </Animated.View>

        <Animated.View
          style={[
            S.membersSidebarWrap,
            {
              width: sidebarWidth,
              transform: [{
                translateX: openAnim.interpolate({ inputRange: [0, 1], outputRange: [sidebarWidth, 0] }),
              }],
            },
          ]}
        >
          <Panel style={S.membersSidebarPanel} noPadBody bodyStyle={S.flex}>
            <View style={S.membersHeader}>
              <View style={{ flex: 1 }}>
                <Text style={S.membersTitle}>Members ({members.length})</Text>
                <Text style={S.membersSubtitle}>
                  {channelType && channelType !== 'standard' ? AUTO_CHANNEL_LABELS[channelType] : 'All team members'}
                </Text>
              </View>
              <Pressable style={S.membersCloseBtn} onPress={closeAnimated} hitSlop={6}>
                <Text style={S.membersCloseLabel}>✕</Text>
              </Pressable>
            </View>

            {!!panelError && <Text style={S.membersError}>{panelError}</Text>}

            {/* The shared dialog scroller (owner, 2026-12-03): one finger, at once, the page behind never moves. */}
            <DialogScroll gap={0}>
              {isAutoChannel && (
                <View style={S.membersAutoNote}>
                  <Text style={S.membersAutoNoteText}>
                    Membership is managed automatically based on team roles.
                  </Text>
                </View>
              )}

              {isManageable && (
                <View style={S.membersLeadActions}>
                  <MemberActionChip label="+ ADD MEMBERS" disabled={working} onPress={() => setShowPicker(v => !v)} />
                  <MemberActionChip label={working ? '…' : 'ADD EVERYONE'} disabled={working} onPress={() => run(onAddEveryone)} />
                </View>
              )}

              {isManageable && showPicker && (
                // Add Members (owner, 2026-11-20): the shared multi-select picker.
                <View style={{ paddingHorizontal: 20, paddingBottom: 16 }}>
                  <MemberPicker
                    teamNumber={currentTeamNumber}
                    people={[...members, ...nonMembers].map(m => ({ id: m.user_id, name: m.display_name, tag: roleLabel(m.role) }))}
                    addedIds={members.map(m => m.user_id)}
                    onAdd={async (ids) => {
                      setPanelError(null)
                      try { await onAddMembers(ids); setShowPicker(false) }
                      catch (e) { return e instanceof Error ? e.message : 'Could not add members.' }
                    }}
                    onCancel={() => setShowPicker(false)}
                    testID="channel-member-picker"
                  />
                </View>
              )}

              {loading ? (
                <Spinner style={{ marginVertical: 24 }} />
              ) : (
                <View style={S.membersList}>
                  {members.map(m => {
                    const options       = permissionOptions(m.role, isMentor)
                    const active        = m.permission !== 'read_only'
                    const controlColor  = active ? STEEL_BLUE : MUTED
                    const isControllable = isManageable && !m.is_mentor && !m.is_auto

                    return (
                      <View key={m.user_id} style={S.memberRow}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={S.memberName} numberOfLines={1}>{m.display_name}</Text>
                        </View>
                        <Text style={S.memberRoleLabel} numberOfLines={1}>
                          {m.is_mentor ? 'MENTOR' : m.role.toUpperCase()}
                        </Text>

                        {isControllable ? (<>
                          <Pressable
                            style={[S.memberToggleChip, { borderColor: controlColor }]}
                            disabled={updatingId === m.user_id || working}
                            onPress={() => handleSetPermission(m.user_id, nextPermission(m.permission, options))}
                          >
                            <Text style={[S.memberToggleChipLabel, { color: controlColor }]}>
                              {updatingId === m.user_id ? '…' : PERM_LABELS[m.permission]}
                            </Text>
                          </Pressable>

                          <MemberRemoveChip
                            disabled={working || updatingId === m.user_id}
                            onPress={() => run(() => onRemoveMember(m.user_id))}
                          />
                        </>) : !m.is_mentor ? (
                          <View style={[S.memberBadgeStatic, { borderColor: controlColor }]}>
                            <Text style={[S.memberBadgeStaticLabel, { color: controlColor }]}>
                              {PERM_LABELS[m.permission]}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    )
                  })}
                </View>
              )}
            </DialogScroll>
          </Panel>
        </Animated.View>
      </View>
    </Modal>
  )
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1048576).toFixed(1)} MB`
}

// ── Styles ────────────────────────────────────────────────────────────────────

const S = StyleSheet.create({
  flex: { flex: 1 },

  // Delete-channel confirm modal
  deleteOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center', justifyContent: 'center', padding: 20,
  },
  deleteDialog: {
    width: '100%', maxWidth: 400, padding: 24, borderRadius: theme.radius.panel,
    backgroundColor: cv('var(--panel)', theme.colors.surface) as any,
    borderWidth: 1, borderColor: cv('var(--border-str)', BORDER_STR) as any,
  },
  deleteTitle: { fontFamily: SANS, fontSize: 16, fontWeight: '600', color: cv('var(--fg)', FG) as any, marginBottom: 10 },
  deleteBody: { fontFamily: SANS, fontSize: 14, color: cv('var(--muted)', MUTED) as any, lineHeight: 20 },
  deleteErrorText: { fontFamily: SANS, fontSize: 12, color: cv('var(--danger)', theme.colors.danger) as any, marginTop: 8 },
  deleteBtnGhost: {
    flex: 1, alignItems: 'center', paddingVertical: 10,
    borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border)', BORDER) as any,
  },
  deleteBtnGhostLabel: { fontFamily: MONO, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },
  deleteBtnDestructive: {
    flex: 1, alignItems: 'center', paddingVertical: 10,
    borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--danger)', theme.colors.danger) as any,
  },
  deleteBtnDestructiveLabel: { fontFamily: MONO, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--danger)', theme.colors.danger) as any },

  // Header
  header: {
    height: PAGE_HEADER_HEIGHT,
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: cv('var(--border)', BORDER) as any,
  },
  // Back affordance — outlined chip matching header control language. Outer
  // Pressable is the real 44px touch target at every width; the inner View
  // is the visible chip, which shrinks at <=390px (item 8) without shrinking
  // the tappable area (hitSlop doesn't expand the clickable box on web).
  backChipOuter: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-start', flexShrink: 0 },
  backChip: {
    justifyContent: 'center',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderWidth: 1, borderRadius: theme.radius.control,
    borderColor: cv('var(--border)', BORDER) as any,
  },
  backChipCompact: { height: 28, paddingVertical: 0, paddingHorizontal: 8 },
  backChipLabel: {
    fontFamily: MONO,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.5,
    color: cv('var(--muted)', MUTED) as any,
  },
  backChipLabelCompact: { fontSize: 11 },
  headerTitle: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  channelHash: {
    fontFamily: MONO,
    fontSize: 14,
    fontWeight: '600',
    color: cv('var(--muted)', MUTED) as any,
    flexShrink: 0,
  },
  channelName: {
    ...PAGE_TITLE,
    flex: 1,
  },
  headerIconBtn: {
    width: 32,
    height: 32,
    borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
    borderColor: BUTTON_EDGE,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headerIconBtnActive: {
    borderColor: STEEL_BLUE,
  },

  // Utility
  centered:  { flex: 1, justifyContent: 'center', alignItems: 'center' },
  errorText: { fontFamily: SANS, fontSize: 15, color: cv('var(--danger)', DANGER) as any },

  // Crisis card
  crisisCard: {
    margin: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: cv('var(--warn)', theme.colors.warn) as any,
    borderRadius: theme.radius.panel,
    backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
  },
  crisisTitle:   { fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--warn)', theme.colors.warn) as any, marginBottom: 4 },
  crisisLine:    { fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any, marginBottom: 8 },
  crisisDismiss: { textTransform: 'uppercase' as const, fontFamily: MONO, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },

  // Message list
  listContent:    { paddingHorizontal: 16, paddingVertical: 12 },
  emptyContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 48 },
  emptyText:      { fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any },

  bubbleBodyDeleted: { fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any, fontStyle: 'italic' },
  bubbleEditedTag:   { fontFamily: SANS, fontSize: 11, color: cv('var(--muted)', MUTED) as any },

  // Wire/node — standard chat rows only. wireCol is a fixed grid column (30px —
  // matches the chat indent of chip(22)+gap(8)) holding a continuous 1px line plus
  // a node at the author-line level. Announcements dropped this entirely — see
  // AnnouncementCard, a standalone Panel with no wire/avatar.
  wireCol: {
    width: 30,
    alignItems: 'center',
    position: 'relative',
    flexShrink: 0,
  },
  wireSeg: {
    position: 'absolute',
    width: 1,
    backgroundColor: cv('var(--border-str)', BORDER_STR) as any,
  },
  // annAuthor/annTime shared by chat's author-line row AND announcement cards.
  annHeaderRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginBottom: 4,
  },
  annAuthor: { fontFamily: SANS, fontSize: 14, fontWeight: '700', color: cv('var(--fg)', FG) as any },
  annTime:   { fontFamily: MONO, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },
  annBody:   { fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any, lineHeight: 22 },

  // Announcement card — standalone Panel, no wire. Header row spaces author (+
  // PINNED chip) left, timestamp right. Body reads larger than chat (announcements
  // deserve emphasis). Footer + dismiss only render for pinned (<48h, not dismissed).
  annCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 10,
  },
  annCardBody:      { fontFamily: SANS, fontSize: 16, color: cv('var(--fg)', FG) as any, lineHeight: 24 },
  annCardBodyMuted: { color: cv('var(--muted)', MUTED) as any },
  annCardFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    borderTopWidth: 1,
    borderTopColor: cv('var(--border)', BORDER) as any,
    marginTop: 12,
    paddingTop: 10,
  },
  pinnedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderWidth: 1, borderRadius: theme.radius.tag,
    borderColor: LIVE_40,
    backgroundColor: LIVE_10,
    flexShrink: 0,
  },
  pinnedChipLabel: { fontFamily: MONO, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--live)', LIVE) as any },
  annDismissChip: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderWidth: 1, borderRadius: theme.radius.tag,
    borderColor: cv('var(--border)', BORDER) as any,
  },
  annDismissLabel: { fontFamily: MONO, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },
  annCardDots: {
    width: 22,
    height: 22,
    borderWidth: 1, borderRadius: theme.radius.tag,
    borderColor: cv('var(--border)', BORDER) as any,
    backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Chat row — same wire column, same annAuthor/annTime/annBody text styles as
  // announcements. Group-leader rows (showAuthor) get the announcements' 12/12
  // breathing room; continuation rows within a group stay tighter.
  chatRow: {
    flexDirection: 'row',
    position: 'relative',
  },
  chatContentLeader: {
    flex: 1,
    paddingTop: 12,
    paddingBottom: 6,
    paddingRight: 16,
  },
  chatContentContinuation: {
    flex: 1,
    paddingTop: 2,
    paddingBottom: 6,
    paddingRight: 16,
  },
  // Reply quote — inset cell directly above message text, hairline left accent
  replyQuote: {
    marginBottom: 3,
    maxWidth: 300,
    borderWidth: 1, borderRadius: theme.radius.tag,
    borderColor: cv('var(--border)', BORDER) as any,
    borderLeftWidth: 2,
    borderLeftColor: cv('var(--live)', LIVE) as any,
    backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  replyQuoteLabel: {
    fontFamily: MONO,
    fontSize: 11,
    fontWeight: '500',
    letterSpacing: 0.5,
    color: cv('var(--live)', LIVE) as any,
    marginBottom: 2,
  },
  replyQuoteBody: {
    fontFamily: SANS,
    fontSize: 12,
    color: cv('var(--muted)', MUTED) as any,
    lineHeight: 16,
  },

  // Reaction chips on bubble
  bubbleReactionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 },
  bubbleReactionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderWidth: 1, borderRadius: theme.radius.tag,
    borderColor: cv('var(--border)', BORDER) as any,
    backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
  },
  bubbleReactionChipActive: { backgroundColor: LIVE_10, borderColor: LIVE_40 },
  bubbleReactionEmoji:      { fontSize: 13 },
  bubbleReactionCount:      { fontFamily: MONO, fontSize: 10, fontWeight: '600', color: cv('var(--muted)', MUTED) as any },
  bubbleReactionCountActive:{ color: cv('var(--live)', LIVE) as any },

  // ⋯ label style — shared by AnnouncementMenu's dots button and this
  // screen's own MessageHoverToolbar/MessageMenu (see "Message hover
  // toolbar + menu" above) — both are local implementations, not a shared
  // cross-surface component (see CLAUDE.md).
  dotsBtnLabel: { fontFamily: MONO, fontSize: 11, color: cv('var(--muted)', MUTED) as any, letterSpacing: 0.5, lineHeight: 14 },

  // Attachment card
  attachmentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
    borderWidth: 1,
    borderTopColor: cv('var(--border-str)', BORDER_STR) as any,
    borderBottomColor: cv('var(--border)', BORDER) as any,
    borderLeftColor: cv('var(--border)', BORDER) as any,
    borderRightColor: cv('var(--border)', BORDER) as any,
    borderRadius: theme.radius.control,
    marginTop: 6,
    paddingVertical: 8,
    paddingHorizontal: 10,
    gap: 10,
    maxWidth: 320,
  },
  attachmentInfo:     { flex: 1 },
  attachmentFilename: { fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', FG) as any },
  attachmentSize:     { fontFamily: MONO, fontSize: 11, color: cv('var(--muted)', MUTED) as any, marginTop: 1 },
  downloadBtn: {
    width: 28,
    height: 28,
    borderWidth: 1, borderRadius: theme.radius.control,
    borderColor: cv('var(--live)', LIVE) as any,
    alignItems: 'center',
    justifyContent: 'center',
  },
  downloadBtnLabel: { fontFamily: MONO_BOLD, fontSize: 14, fontWeight: '700', color: cv('var(--live)', LIVE) as any },

  // Input area — no border by default. Chat adds its own full-perimeter
  // "outside rim" (matching the left nav's own rim color) via an inline
  // override at the call site; Announcements deliberately stays borderless
  // here (its outline lives on inputWrap instead) — see both JSX call sites.
  inputRow: {
    // Same background as inputWrap (nav grey) and sits 5px further out on
    // every side, so THIS outer rectangle — not inputWrap's own border — is
    // what actually reads as "the edge of the message box." It had radius:0
    // the whole time, which is why rounding inputWrap alone never showed up:
    // inputWrap's rounded corners were sitting invisibly inside this bigger
    // square one. Matches the sidebar nav's radius, same as inputWrap.
    borderRadius: theme.radius.control,
    overflow: 'hidden',
    // The blank margin between inputWrap's border and this row's own edges —
    // uniform on all four sides now, matching left/right's already-correct
    // 5px (was paddingTop:10/paddingBottom:8 vs 5/5 left-right — the actual
    // "way more top-down room" complaint; the previous fix wrongly touched
    // inputWrap's own internal padding instead of this outer spacing).
    padding: 5,
  },
  inputError: { fontFamily: MONO, fontSize: 11, color: cv('var(--danger)', DANGER) as any, letterSpacing: 0.5, marginBottom: 4 },

  // ── Poll composer ──────────────────────────────────────────────────────────
  // Stronger border + --fg text (was --border/--muted) — site walkthrough
  // item 2a: this chip blended into the composer at rest.
  pollToggleChip: {
    // B1: the standard chip height, level with the send button.
    height: 32,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderWidth: 1, backgroundColor: BUTTON_FILL,
    borderRadius: theme.radius.control,
    borderColor: cv('var(--border-str)', BORDER_STR) as any,
  },
  pollToggleLabel: {
    fontFamily: MONO, fontSize: 11, fontWeight: '500',
    letterSpacing: 0.5, color: cv('var(--fg)', FG) as any,
  },
  // REMOVE POLL only (the composer-level action, not pollRemoveBtn/Label's
  // per-option ✕ below) — deliberately grey at all times, unlike + POLL/
  // SEND POLL's brighter --border-str/--fg treatment, since it's a
  // secondary/destructive-ish action, not the primary one in this row.
  pollRemovePollChip: {
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderRadius: theme.radius.control,
    borderColor: cv('var(--border)', BORDER) as any,
  },
  pollRemovePollLabel: {
    fontFamily: MONO, fontSize: 11, fontWeight: '500',
    letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any,
  },
  pollBuilder: {
    marginTop: 6,
    gap: 6,
    padding: 12,
    borderWidth: 1,
    borderColor: cv('var(--border)', BORDER) as any,
    borderRadius: theme.radius.panel,
    backgroundColor: cv('var(--panel)', SURFACE) as any,
  },
  // 11px sits under design.md's 12px mono floor, so these labels take the
  // documented substitution: Mona Sans Medium 500 at letterSpacing 0.5.
  pollFieldLabel: {
    ...FIELD_LABEL_TEXT, color: cv('var(--muted)', MUTED) as any, marginTop: 4,
  },
  pollInput: {
    backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
    borderWidth: 1,
    borderRadius: theme.radius.control,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontFamily: SANS,
    fontSize: 14,
    color: cv('var(--fg)', FG) as any,
  },
  pollRemoveBtn: {
    width: 28, height: 28, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag,
    borderColor: BUTTON_EDGE,
    alignItems: 'center', justifyContent: 'center', flexShrink: 0,
  },
  pollRemoveLabel: { fontFamily: MONO, fontSize: 11, color: cv('var(--muted)', MUTED) as any, lineHeight: 14 },
  pollTypeChip: {
    paddingVertical: 5, paddingHorizontal: 10,
    borderWidth: 1, borderRadius: theme.radius.control,
    borderColor: cv('var(--border)', BORDER) as any,
  },
  pollTypeChipLabel: {
    fontFamily: MONO, fontSize: 11, fontWeight: '500',
    letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any,
  },
  pollAddOptionBtn: {
    alignSelf: 'flex-start',
    paddingVertical: 5, paddingHorizontal: 10,
    borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
    borderColor: BUTTON_EDGE,
  },
  pollAddOptionLabel: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any },
  // Dedicated send action for the poll composer (item 3) — same bordered
  // mono-chip treatment as pollToggleChip/pollAddOptionBtn, not the blue
  // circular sendBtn: a chip enabling once its own form is valid is not a
  // live/status signal (CLAUDE.md's binding color rule).
  pollSendBtn: {
    alignSelf: 'flex-start',
    paddingVertical: 5, paddingHorizontal: 10,
    borderWidth: 1, borderRadius: theme.radius.control,
    borderColor: cv('var(--border-str)', BORDER_STR) as any,
  },
  pollSendBtnDisabled: {
    borderColor: cv('var(--border)', BORDER) as any,
    opacity: 0.4,
  },
  pollBuilderFooter: {
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 8,
    marginTop: 10, paddingTop: 12,
    borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any,
  },
  pollSendBtnLabel: {
    fontFamily: MONO, fontSize: 11, fontWeight: '500',
    letterSpacing: 0.5, color: cv('var(--fg)', FG) as any,
  },

  // ── Poll display (inside an announcement card) ─────────────────────────────
  // One look in chat and in announcements (owner, 2026-11-13): its own
  // bordered panel-coloured box, whatever it sits on.
  pollCard: {
    marginTop: 12,
    padding: 14,
    borderWidth: 1,
    borderRadius: theme.radius.panel,
    borderColor: cv('var(--border)', BORDER) as any,
    backgroundColor: cv('var(--panel)', SURFACE) as any,
  },
  pollQuestion: { fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', FG) as any },
  pollMetaRow:  { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 3 },
  pollTypeLabel: {
    fontFamily: MONO, fontSize: 11, letterSpacing: 0.5,
    color: cv('var(--muted)', MUTED) as any,
  },
  pollClosedLabel: { textTransform: 'uppercase' as const,
    fontFamily: MONO, fontSize: 11, letterSpacing: 0.5,
    color: cv('var(--muted)', MUTED) as any,
  },
  pollOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: theme.radius.control,
    borderColor: cv('var(--border-str)', BORDER_STR) as any,
    // A visible fill against the panel (owner, 2026-11-13).
    backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
    overflow: 'hidden',
    position: 'relative',
  },
  pollOptionHover: {
    borderColor: cv('var(--muted)', MUTED) as any,
  },
  pollOptionMine: {
    backgroundColor: cv('var(--secondary)', '#2E3640') as any,
    borderColor: cv('var(--fg)', FG) as any,
  },
  // Proportional result fill, one step lighter than the option's own fill;
  // deliberately subtle, never a coloured bar.
  pollOptionFill: {
    position: 'absolute', left: 0, top: 0, bottom: 0,
    backgroundColor: 'rgba(227,229,230,0.07)',
  },
  pollOptionLabel: { fontFamily: SANS, fontSize: 14, color: cv('var(--muted)', MUTED) as any, flex: 1, minWidth: 0 },
  pollOptionPct: {
    fontFamily: MONO_BOLD, fontSize: 12, fontWeight: '600',
    color: cv('var(--fg)', FG) as any, flexShrink: 0,
  },
  // 11px is under design.md's 12px mono floor, so the vote-count/voter line
  // takes the documented substitution: Mona Sans Medium 500, tracking 0.5.
  pollOptionMeta: {
    fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
    color: cv('var(--muted)', MUTED) as any, paddingLeft: 2,
  },
  pollFooter: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 10, marginTop: 10,
  },
  pollRespondents: {
    fontFamily: MONO, fontSize: 11, letterSpacing: 0.5,
    color: cv('var(--muted)', MUTED) as any,
  },
  pollCloseChip: {
    paddingVertical: 4, paddingHorizontal: 9,
    borderWidth: 1, borderRadius: theme.radius.tag,
    borderColor: cv('var(--border)', BORDER) as any,
  },
  pollCloseLabel: {
    fontFamily: MONO, fontSize: 11, fontWeight: '500',
    letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any,
  },
  // Overlay shown on top of the dimmed/blurred poll while its announcement
  // is being edited (item 3) — the poll itself is never editable.
  pollEditOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center', justifyContent: 'center',
  },
  pollEditOverlayLabel: {
    fontFamily: SANS, fontSize: 13, fontWeight: '600', color: cv('var(--fg)', FG) as any,
    paddingVertical: 6, paddingHorizontal: 12,
    borderWidth: 1, borderRadius: theme.radius.control,
    borderColor: cv('var(--border-str)', BORDER_STR) as any,
    backgroundColor: cv('var(--panel)', SURFACE) as any,
  },

  // Reply bar above input — inset-cell language
  replyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
    borderWidth: 1, borderRadius: theme.radius.control,
    borderLeftWidth: 2,
    borderLeftColor: cv('var(--live)', LIVE) as any,
    borderColor: cv('var(--border)', BORDER) as any,
    paddingVertical: 6,
    paddingHorizontal: 10,
    marginBottom: 6,
  },
  replyBarContent:      { flex: 1 },
  replyBarLabel:        { fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--live)', LIVE) as any, marginBottom: 1 },
  replyBarBody:         { fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any },
  replyBarCancel: {
    width: 28,
    height: 28,
    borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
    borderColor: BUTTON_EDGE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  replyBarCancelLabel:  { fontFamily: MONO_BOLD, fontSize: 11, color: cv('var(--muted)', MUTED) as any, fontWeight: '700' },

  // Pending attachment chip
  pendingAttachBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
    borderWidth: 1, borderRadius: theme.radius.control,
    borderColor: cv('var(--border)', BORDER) as any,
    paddingVertical: 6,
    paddingHorizontal: 10,
    marginBottom: 6,
  },
  pendingAttachName:        { fontFamily: SANS, fontSize: 13, color: cv('var(--fg)', FG) as any, flex: 1 },
  pendingAttachSize:        { fontFamily: MONO, fontSize: 11, color: cv('var(--muted)', MUTED) as any },
  pendingAttachRemove: {
    width: 28,
    height: 28,
    borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
    borderColor: BUTTON_EDGE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingAttachRemoveLabel: { fontFamily: MONO_BOLD, fontSize: 11, color: cv('var(--muted)', MUTED) as any, fontWeight: '700' },

  // Input wrap — instrument-style control bar. Base border here is
  // Announcements' outline (recolored to a uniform BORDER — the same rim
  // color as the left nav's own .panel border — via inline override at that
  // call site). Chat instead puts its outline on inputRow as an outside rim
  // and removes this inner one via inline override at its own call site.
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    // Standard text-entry fill (item 3: colors.surfaceAlt) — was --panel.
    backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
    borderWidth: 1,
    borderColor: cv('var(--border)', BORDER) as any,
    borderTopColor: cv('var(--border-str)', BORDER_STR) as any,
    // Standard text-entry radius (item 3: 8px) — was 3, matching the sidebar
    // nav's radius; overflow:'hidden' below still keeps the rounding visible
    // against the flush icon buttons/textarea.
    borderRadius: theme.radius.tag,
    overflow: 'hidden',
    paddingHorizontal: 8,
    gap: 6,
    minHeight: 50,
  },
  // Square chip icon buttons (+, emoji)
  // C1 (2026-11-03): the attach button matches + POLL and send beside it:
  // the standard 32px chip, --border-str edge, 2px radius.
  iconBtn: {
    width: 32,
    height: 32,
    borderWidth: 1, backgroundColor: BUTTON_FILL,
    borderRadius: theme.radius.control,
    borderColor: cv('var(--border-str)', BORDER_STR) as any,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  iconBtnDisabled: { opacity: 0.35 },
  iconBtnLabel: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    fontSize: 17,
    lineHeight: 30,
    textAlign: 'center',
    color: cv('var(--fg)', FG) as any,
    fontFamily: SANS,
    fontWeight: '300',
    transform: [{ translateY: -1 }],
  },
  input: {
    flex: 1,
    alignSelf: 'center',
    fontFamily: SANS,
    fontSize: 15,
    color: cv('var(--fg)', FG) as any,
    maxHeight: 120,
    // paddingTop is intentionally much larger than paddingBottom — that's
    // what keeps the placeholder/typed text optically centered in the bar,
    // not a bug (a same-looking "fix" to a small symmetric value previously
    // pushed the text visibly higher than center). 25 = the prior tuned
    // value of 20 + 5px, moved down on request.
    paddingTop: 25,
    paddingBottom: 4,
    paddingLeft: 4,
    minHeight: 28,
  },
  // C1/A1 (2026-11-03): send is the original neutral bordered chip, not a blue
  // fill (blue is the live signal). Square, the standard 32px chip height so it
  // lines up with + POLL; on touch screens lib/touchHitAreas.ts grows the tap
  // area (react-native-web ignores hitSlop). Disabled keeps a
  // visible dim outline instead of vanishing into the panel.
  sendBtn: {
    width: 32,
    height: 32,
    borderWidth: 1,
    borderRadius: theme.radius.control,
    borderColor: cv('var(--border-str)', BORDER_STR) as any,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sendBtnDisabled: { borderColor: cv('var(--border)', BORDER) as any },
  sendBtnLabel:    { fontFamily: MONO_BOLD, fontSize: 14, fontWeight: '700', color: cv('var(--fg)', FG) as any, lineHeight: 30, textAlign: 'center' },
  sendBtnLabelDisabled: { color: cv('var(--text-low)', theme.colors.textLow) as any },

  // Read-only notice
  readOnlyNotice: {
    backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
    borderWidth: 1,
    borderColor: cv('var(--border)', BORDER) as any,
    borderRadius: theme.radius.control,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  readOnlyText: { fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--muted)', MUTED) as any, marginBottom: 2 },
  readOnlyHint: { fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any },

  // menuOverlay/menuSheet/menuReactionRow/reactionBtn*/menuDivider/menuAction/
  // menuDismiss — all removed with the old MessageActionsMenu and the
  // pre-standardization AnnouncementMenu option+edit sheet. Both message and
  // announcement editing are now inline (EDIT_TEXTAREA/EDIT_CHIP_BTN above);
  // the 3-dot option list uses the shared anchored-popover pattern (AnnMenuItem
  // above, MessageMenuItem below).

  // Members panel — right sidebar overlay (never a bottom sheet/modal sheet;
  // see CLAUDE.md's "Bottom sheets are banned" rule). membersRoot fills the
  // Modal's full-screen portal; the backdrop and the sliding panel are its
  // two children, backdrop first so the panel paints on top.
  membersRoot: { flex: 1, flexDirection: 'row', justifyContent: 'flex-end' },
  membersSidebarWrap: {
    // Elevation shadow (from the shared Panel/.panel surface) needs somewhere
    // to fall — the wrap itself must not clip it, only the Panel inside clips
    // its own corners.
    height: '100%' as any,
  },
  // Border/radius intentionally left untouched — Panel's `.panel` CSS class
  // locks those `!important` on web (the elevation-system lock; see the
  // "Color tokens" section in CLAUDE.md), so a per-side override here would
  // silently do nothing on web anyway. Letting the standard bordered/rounded
  // card sit flush at the viewport edge is the conformant look, not a hack.
  membersSidebarPanel: {
    flex: 1,
  },
  membersHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: cv('var(--border)', BORDER) as any,
  },
  membersTitle:    { fontFamily: SANS, fontSize: 16, fontWeight: '700', color: cv('var(--fg)', FG) as any },
  membersCloseBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  membersCloseLabel:    { fontFamily: MONO_BOLD, fontSize: 12, color: cv('var(--muted)', MUTED) as any, fontWeight: '700' },
  membersSubtitle:      { fontFamily: MONO, fontSize: 10, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any, marginTop: 3, textTransform: 'uppercase' },
  membersAutoNote: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: cv('var(--border)', BORDER) as any,
  },
  membersAutoNoteText: { fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any },
  membersLeadActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: cv('var(--border)', BORDER) as any,
  },
  membersList:            { paddingHorizontal: 16, paddingVertical: 4 },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: cv('var(--border)', BORDER) as any,
    gap: 8,
  },
  memberName:            { fontFamily: SANS, fontSize: 13, fontWeight: '600', color: cv('var(--fg)', FG) as any },
  memberRoleLabel: {
    fontFamily: MONO,
    fontSize: 9,
    letterSpacing: 0.5,
    color: cv('var(--muted)', MUTED) as any,
    flexShrink: 0,
  },
  // Static, non-interactive permission badge — shown for auto/role-based
  // members and for viewers without edit rights (same visual language as
  // memberToggleChip below, just not a Pressable).
  memberBadgeStatic: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: theme.radius.tag,
    borderWidth: 1,
    flexShrink: 0,
  },
  memberBadgeStaticLabel: { fontFamily: MONO, fontSize: 10, fontWeight: '600', letterSpacing: 0.5 },
  // "CAN SEND" toggle chip — steel-blue border when active (messaging/admin),
  // muted border when read-only. Never the old bright-LIVE-blue full box.
  memberToggleChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: theme.radius.tag,
    borderWidth: 1,
    flexShrink: 0,
  },
  memberToggleChipLabel: { fontFamily: MONO, fontSize: 10, fontWeight: '600', letterSpacing: 0.5 },
  // ✕ removal chip — muted at rest; MemberRemoveChip supplies the
  // hover-only danger border/fill inline, this only sets the fixed geometry.
  memberRemoveChip: {
    width: 28,
    height: 28,
    borderRadius: theme.radius.tag,
    borderWidth: 1, backgroundColor: BUTTON_FILL,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  memberRemoveChipLabel: { fontFamily: MONO, fontSize: 11, color: cv('var(--muted)', MUTED) as any, fontWeight: '600' },
  membersAddPickerHeader:   { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 },
  membersAddPickerTitle:    { fontFamily: SANS, fontSize: 13, fontWeight: '600', color: cv('var(--fg)', FG) as any },
  membersPickerEmpty:       { fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any, marginTop: 8 },
  membersPickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: cv('var(--border)', BORDER) as any,
    gap: 8,
  },
  membersPickerName:        { fontFamily: SANS, fontSize: 13, color: cv('var(--fg)', FG) as any, flex: 1, minWidth: 0 },
  membersPickerRole:        { fontFamily: MONO, fontSize: 9, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any, flexShrink: 0 },
  membersError: {
    fontFamily: SANS_MED,
    fontSize: 11,
    color: cv('var(--danger)', DANGER) as any,
    paddingHorizontal: 16,
    paddingTop: 8,
    letterSpacing: 0.5,
  },
})
