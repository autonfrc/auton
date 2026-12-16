// Message submission pipeline for team channels.
// Rate limit: 30 msgs / 5 min. No PII stripping (contact details are a core team feature). Content is checked by
// the same shared keyword filter used everywhere else in the app (contentFilter.ts),
// with no AI and no outside service (CTO feedback Phase 5, migration 153):
//   profanity / slur -> rejected (400)
//   harassment       -> rejected (400, "breaks your team's rules") AND a safety
//                       flag is raised for the team's safety contacts
//   self-harm        -> DELIVERED as normal (the conversation keeps its context);
//                       the database trigger raises the flag on insert, this
//                       function emails the safety contacts, and the response
//                       carries support: true so the app shows the sender the
//                       private support card (which never says anyone was told).
import { createClient } from '@supabase/supabase-js'
import { channelFeature, getMembership, isAdult, isMember, isModuleOff, isTeamReadOnly, MODULE_OFF_MESSAGE, READ_ONLY_MESSAGE } from '../_shared/access.ts'
import { checkContent, detectSafety } from '../_shared/contentFilter.ts'
import { APP_ORIGIN } from '../_shared/origins.ts'
import { inBackground, raiseFlag, sendFlagAlerts } from '../_shared/safety.ts'
import { withCors } from '../_shared/cors.ts'
import { clientError } from '../_shared/errors.ts'
import { renderEmail } from '../_shared/emailLayout.ts'
import { announcementMember } from '../_shared/emailTemplates.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return json({ error: 'No authorization header' }, 401)

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  const { data: { user }, error: authErr } = await admin.auth.getUser(
    authHeader.replace('Bearer ', ''),
  )
  if (authErr || !user) return json({ error: 'Invalid token' }, 401)

  const body = await req.json().catch(() => null)
  const messageBody: string = (body?.body ?? '').trim()
  const attachmentId: string | null = body?.attachment_id ?? null
  if (!body?.channel_id || (!messageBody && !attachmentId)) {
    return json({ error: 'channel_id and body or attachment_id are required' }, 400)
  }

  const channelId: string = body.channel_id
  const replyToId: string | null = body?.reply_to_id ?? null

  // Verify channel exists and caller is an active team member
  const { data: channel } = await admin
    .from('channels')
    .select('team_number, channel_type')
    .eq('id', channelId)
    .single()

  if (!channel) return json({ error: 'Channel not found' }, 404)

  const membership = await getMembership(admin, channel.team_number, user.id)
  if (!isMember(membership)) return json({ error: 'Not a member of this team' }, 403)
  if (await isTeamReadOnly(admin, channel.team_number)) return json({ error: READ_ONLY_MESSAGE, code: 'team_read_only' }, 403)
  if (await isModuleOff(admin, channel.team_number, channelFeature(channel.channel_type))) return json({ error: MODULE_OFF_MESSAGE, code: 'module_off' }, 403)

  // Per-channel send check, the same rules as is_channel_sender() (migration
  // 148). Adults can send in every channel.
  if (!isAdult(membership)) {
    const cType: string = channel.channel_type ?? 'standard'

    if (cType === 'mentors') {
      // #mentors: adults only
      return json({ error: 'You are not a member of this channel' }, 403)
    } else if (cType === 'leads') {
      // the leads channel: adults and student leads (migration 170, the same
      // rule as is_channel_sender)
      if (!membership?.is_student_lead) {
        return json({ error: 'You are not a member of this channel' }, 403)
      }
    } else {
      // team / standard channels: require explicit channel_members row
      const { data: cm } = await admin
        .from('channel_members')
        .select('permission')
        .eq('channel_id', channelId)
        .eq('user_id', user.id)
        .single()
      if (!cm)                           return json({ error: 'You are not a member of this channel' }, 403)
      if (cm.permission === 'read_only') return json({ error: 'You are read-only in this channel'    }, 403)
    }
  }

  // Validate reply target — must exist and be in the same channel
  if (replyToId) {
    const { data: replyMsg } = await admin
      .from('messages')
      .select('channel_id')
      .eq('id', replyToId)
      .single()
    if (!replyMsg) return json({ error: 'Reply target not found' }, 404)
    if (replyMsg.channel_id !== channelId) return json({ error: 'Cannot reply to a message in a different channel' }, 400)
  }

  // Validate attachment if provided — team, channel, and uploader must all match
  if (attachmentId) {
    const { data: attachment } = await admin
      .from('team_files')
      .select('team_number, context, context_id, uploader_id')
      .eq('id', attachmentId)
      .single()
    if (!attachment) return json({ error: 'Attachment not found' }, 404)
    if (attachment.team_number !== channel.team_number)
      return json({ error: 'Attachment does not belong to this team' }, 403)
    if (attachment.context !== 'chat')
      return json({ error: 'Attachment was not uploaded for chat' }, 403)
    if (attachment.context_id !== channelId)
      return json({ error: 'Attachment was not uploaded to this channel' }, 403)
    if (attachment.uploader_id !== user.id)
      return json({ error: 'Attachment must be uploaded by the message author' }, 403)
  }

  // Rate limit: 30 messages per 5 minutes
  const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString()
  const { count: recentCount } = await admin
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('author_id', user.id)
    .gte('created_at', fiveMinAgo)

  if ((recentCount ?? 0) >= 30) {
    return json({ error: 'You are sending messages too quickly. Please wait a moment.' }, 429)
  }

  // Keyword filter — same checkContent() used everywhere else in the app.
  const filtered = checkContent(messageBody)
  if (filtered.category === 'harassment') {
    // Not saved; the flag (with a snapshot of the text) is the only record.
    const hit = detectSafety(messageBody)
    try {
      const flagId = await raiseFlag(admin, {
        team: channel.team_number, user: user.id, category: 'harassment', phrase: hit?.phrase ?? 'harassment',
        text: messageBody, sourceTable: 'messages', sourceColumn: 'body',
        context: { channel_id: channelId }, blocked: true,
      })
      if (flagId) await inBackground(sendFlagAlerts(admin, [flagId]))
    } catch (e) {
      console.error('submit-message: flag failed:', e instanceof Error ? e.message : String(e))
    }
    return json({ error: filtered.reason, category: 'harassment' }, 400)
  }
  if (filtered.blocked) {
    return json({ error: filtered.reason, category: filtered.category }, 400)
  }
  const selfHarm = filtered.category === 'self_harm'

  const { data: inserted, error: insertErr } = await admin
    .from('messages')
    .insert({
      channel_id: channelId,
      author_id: user.id,
      body: messageBody || null,
      attachment_id: attachmentId ?? null,
      reply_to_id: replyToId,
    })
    .select('id')
    .single()

  if (insertErr) return json({ error: clientError(insertErr, 'Could not send the message. Try again.', 'submit-message') }, 500)

  // Self-harm: the insert trigger raised the flag; email the safety contacts.
  if (selfHarm && inserted?.id) {
    const { data: raised } = await admin.from('safety_flags').select('id').eq('source_id', inserted.id)
    const ids = ((raised ?? []) as { id: string }[]).map((f) => f.id)
    if (ids.length) await inBackground(sendFlagAlerts(admin, ids))
  }

  // Announcement channel: fan out email notifications to opted-in team
  // members. Fire-and-forget: the message is already committed, and the fan-out
  // (one Resend call per opted-in recipient) must not hold the response. The
  // promise is handed to EdgeRuntime.waitUntil so the worker stays alive until
  // the sends finish. Best-effort: a missing RESEND_API_KEY or a per-recipient
  // send failure never fails the message send itself, and nothing is awaited here.
  if (channel.channel_type === 'announcements' && messageBody) {
    const emails = sendAnnouncementEmails(admin, channel.team_number, messageBody).catch(() => {})
    // deno-lint-ignore no-explicit-any
    const runtime = (globalThis as any).EdgeRuntime
    if (runtime?.waitUntil) runtime.waitUntil(emails)
  }

  return json({ id: inserted?.id, support: selfHarm })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

// deno-lint-ignore no-explicit-any
async function sendAnnouncementEmails(admin: any, teamNumber: number, body: string) {
  const resendKey = Deno.env.get('RESEND_API_KEY')
  if (!resendKey) return

  // Announcement emails turned off (202), or automated notices to students
  // (203: students are skipped, the team admin and mentors still get them).
  if (await isModuleOff(admin, teamNumber, 'chat.announcement_emails')) return
  const studentsOff = await isModuleOff(admin, teamNumber, 'notifications.students')

  const { data: team } = await admin.from('teams').select('name').eq('team_number', teamNumber).single()
  const teamName = team?.name ?? `Team ${teamNumber}`

  const { data: allMembers } = await admin
    .from('team_members')
    .select('user_id, role')
    .eq('team_number', teamNumber)
  // deno-lint-ignore no-explicit-any
  const members = (allMembers ?? []).filter((m: any) => !(studentsOff && m.role === 'student'))
  if (!members.length) return

  const { data: prefsRows } = await admin
    .from('notification_prefs')
    .select('user_id, prefs')
    // deno-lint-ignore no-explicit-any
    .in('user_id', members.map((m: any) => m.user_id))

  // deno-lint-ignore no-explicit-any
  const optedIn = (prefsRows ?? []).filter((p: any) => p.prefs?.email_announcements === true)
  if (!optedIn.length) return

  const fromAddress = Deno.env.get('ANNOUNCEMENT_EMAIL_FROM') ?? 'Auton <support@autonfrc.com>'

  for (const p of optedIn) {
    const { data: userData } = await admin.auth.admin.getUserById(p.user_id)
    const email = userData?.user?.email
    if (!email) continue
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: fromAddress,
        to: email,
        subject: `New Announcement — ${teamName}`,
        ...renderEmail(announcementMember({ teamName, body, appUrl: APP_ORIGIN })),
      }),
    }).catch(() => {})
  }
}
