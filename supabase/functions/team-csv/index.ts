import { createClient } from '@supabase/supabase-js'
import { getMembership, isAdult, isModuleOff, MODULE_OFF_MESSAGE } from '../_shared/access.ts'
import { withCors } from '../_shared/cors.ts'
import { clientError } from '../_shared/errors.ts'
import { formatDurationMinutes } from '../_shared/duration.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'GET' && req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405)
  }

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return json({ error: 'No authorization header' }, 401)

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  const { data: { user }, error: authError } = await admin.auth.getUser(
    authHeader.replace('Bearer ', ''),
  )
  if (authError || !user) return json({ error: 'Invalid token' }, 401)

  const url = new URL(req.url)
  let teamNumber: number | null = null
  let season: number | null = null

  if (req.method === 'POST') {
    const body = await req.json().catch(() => ({}))
    teamNumber = Number(body.team_number) || null
    season = Number(body.season) || null
  } else {
    teamNumber = Number(url.searchParams.get('team_number')) || null
    season = Number(url.searchParams.get('season')) || null
  }

  if (!teamNumber) return json({ error: 'team_number is required' }, 400)

  // Exporting team data is adults-only (migration 148): the team admin or a
  // mentor, never a student, whatever permissions they hold.
  if (!isAdult(await getMembership(admin, teamNumber, user.id))) {
    return json({ error: 'Only the team admin and mentors can export team data.' }, 403)
  }
  if (await isModuleOff(admin, teamNumber, 'hours')) return json({ error: MODULE_OFF_MESSAGE, code: 'module_off' }, 403)

  // Fetch signins for all team meetings, scoped server-side
  let meetingsQuery = admin
    .from('meetings')
    .select('id, title, starts_at, season, kind')
    .eq('team_number', teamNumber)

  if (season) meetingsQuery = meetingsQuery.eq('season', season)

  const { data: meetings, error: mErr } = await meetingsQuery
  if (mErr) return json({ error: clientError(mErr, 'Could not build the export. Try again.', 'team-csv') }, 500)
  if (!meetings || meetings.length === 0) {
    return csvResponse('display_name,meeting_title,date,season,location,clock_in,clock_out,hours,time,auto_signed_out,needs_review\n', teamNumber, season)
  }

  const meetingIds = meetings.map((m) => m.id)
  const meetingMap = Object.fromEntries(meetings.map((m) => [m.id, m]))

  const { data: signins, error: sErr } = await admin
    .from('signins')
    // signins has two keys to profiles (user_id, adjusted_by): pin the join to
    // user_id, or PostgREST rejects it as ambiguous (PGRST201).
    .select('meeting_id, user_id, clock_in_at, clock_out_at, auto_closed, location_name, needs_review, profiles!user_id(display_name)')
    .in('meeting_id', meetingIds)
    .order('clock_in_at')

  if (sErr) return json({ error: clientError(sErr, 'Could not build the export. Try again.', 'team-csv') }, 500)

  const rows = [
    'display_name,meeting_title,date,season,location,clock_in,clock_out,hours,time,auto_signed_out,needs_review',
  ]

  for (const s of signins ?? []) {
    const meeting = meetingMap[s.meeting_id]
    // user_id is NULL once the person's account is deleted (migration 146).
    const name = csvEscape((s.profiles as unknown as { display_name: string } | null)?.display_name ?? 'Former member')
    const title = csvEscape(meeting?.title ?? '')
    // An open-hours record (migration 205) starts at the previous day's cutoff:
    // date its sessions by the sign-in itself.
    const date = meeting?.kind === 'open' && s.clock_in_at
      ? new Date(s.clock_in_at).toISOString().slice(0, 10)
      : meeting ? new Date(meeting.starts_at).toISOString().slice(0, 10) : ''
    const seasonVal = meeting?.season ?? ''
    // location: its name when the sign-in was made (migration 204); empty for none.
    const location = csvEscape((s as { location_name?: string | null }).location_name ?? '')
    const clockIn = s.clock_in_at ? new Date(s.clock_in_at).toISOString() : ''
    const clockOut = s.clock_out_at ? new Date(s.clock_out_at).toISOString() : ''
    const hours = s.clock_in_at && s.clock_out_at
      ? ((new Date(s.clock_out_at).getTime() - new Date(s.clock_in_at).getTime()) / 3_600_000).toFixed(2)
      : ''
    // time: the same length as people see it in the app ("6h 14m").
    const time = s.clock_in_at && s.clock_out_at
      ? formatDurationMinutes((new Date(s.clock_out_at).getTime() - new Date(s.clock_in_at).getTime()) / 60_000)
      : ''
    // auto_signed_out: End Meeting, the end-time close or Sign Out Everyone
    // closed it, not the student (signins.auto_closed).
    const auto = s.clock_out_at ? (s.auto_closed ? 'yes' : 'no') : ''
    // needs_review: an open-hours session the hourly close ended (205), not yet
    // fixed or checked by an adult.
    const review = (s as { needs_review?: boolean }).needs_review ? 'yes' : 'no'
    rows.push(`${name},${title},${date},${seasonVal},${location},${clockIn},${clockOut},${hours},${time},${auto},${review}`)
  }

  return csvResponse(rows.join('\n') + '\n', teamNumber, season)
}))

function csvEscape(s: string): string {
  // Formula injection (CWE-1236): Excel/Sheets/Numbers evaluate a cell that
  // starts with = + - @ (or a tab/CR, which some apps strip before deciding).
  // display_name and meeting titles are user-typed, and this file is opened by
  // a mentor or lead, so a member named `=HYPERLINK(...)` would run in their
  // spreadsheet. A leading single quote makes the cell inert text. This must run
  // BEFORE the quoting below — wrapping a cell in quotes does not stop it being
  // evaluated, since the parser strips the quotes first.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return '"' + s.replace(/"/g, '""') + '"'
  }
  return s
}

function csvResponse(csv: string, teamNumber: number | null, season: number | null) {
  const filename = `team-${teamNumber ?? 'unknown'}-hours${season ? `-${season}` : ''}.csv`
  return new Response(csv, {
    headers: {
      ...corsHeaders,
      'Content-Type': 'text/csv',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  })
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
