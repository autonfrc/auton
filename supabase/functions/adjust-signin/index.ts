import { createClient } from '@supabase/supabase-js'
import { getMembership, isAdult, isModuleOff, MODULE_OFF_MESSAGE } from '../_shared/access.ts'
import { withCors } from '../_shared/cors.ts'
import { clientError } from '../_shared/errors.ts'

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

  const { data: { user }, error: authError } = await admin.auth.getUser(
    authHeader.replace('Bearer ', ''),
  )
  if (authError || !user) return json({ error: 'Invalid token' }, 401)

  const body = await req.json().catch(() => null)
  // L4 (2026-11-08): no free-text reason; audit rows carry no typed text.
  const { signin_id, clock_in_at, clock_out_at } = body ?? {}

  if (!signin_id || typeof signin_id !== 'string') {
    return json({ error: 'signin_id is required' }, 400)
  }

  // Fetch the signin + its meeting to check team and validate caller
  const { data: signin } = await admin
    .from('signins')
    .select('id, meeting_id, user_id, clock_in_at, clock_out_at, meetings(team_number)')
    .eq('id', signin_id)
    .single()

  if (!signin) return json({ error: 'Signin not found' }, 404)

  const teamNumber = (signin.meetings as unknown as { team_number: number }).team_number

  // Adjusting hours is for adults (the team admin or a mentor), the same as
  // approving hours requests (hour_adjustments RLS, migration 148).
  if (!isAdult(await getMembership(admin, teamNumber, user.id))) {
    return json({ error: 'Only the team admin and mentors can adjust sign-in times.' }, 403)
  }
  if (await isModuleOff(admin, teamNumber, 'hours')) return json({ error: MODULE_OFF_MESSAGE, code: 'module_off' }, 403)

  // Validate times if provided
  // Each time sent must parse, and the resulting pair must be in order.
  for (const v of [clock_in_at, clock_out_at]) {
    if (v !== undefined && v !== null && (typeof v !== 'string' || isNaN(new Date(v).getTime())))
      return json({ error: 'Invalid timestamp format' }, 400)
  }
  if (clock_in_at === null) return json({ error: 'clock_in_at cannot be empty' }, 400)
  const newIn = clock_in_at ?? signin.clock_in_at
  const newOut = clock_out_at === undefined ? signin.clock_out_at : clock_out_at
  if (newIn && newOut && new Date(newOut).getTime() <= new Date(newIn).getTime())
    return json({ error: 'clock_out_at must be after clock_in_at' }, 400)

  const updatePayload: Record<string, unknown> = { adjusted_by: user.id }
  if (clock_in_at !== undefined) updatePayload.clock_in_at = clock_in_at
  if (clock_out_at !== undefined) updatePayload.clock_out_at = clock_out_at

  // Service-role client bypasses the signin immutability trigger
  const { error: updateErr } = await admin
    .from('signins')
    .update(updatePayload)
    .eq('id', signin_id)

  if (updateErr) return json({ error: clientError(updateErr, 'Could not adjust the sign-in. Try again.', 'adjust-signin') }, 500)

  // Append-only audit record
  await admin.from('audit_log').insert({
    actor_id: user.id,
    action: 'hours_adjust',
    subject_type: 'signin',
    subject_id: signin_id,
    detail: {
      team_number: teamNumber,
      target_user_id: signin.user_id,
      old_clock_in_at: signin.clock_in_at,
      old_clock_out_at: signin.clock_out_at,
      new_clock_in_at: clock_in_at ?? signin.clock_in_at,
      new_clock_out_at: clock_out_at ?? signin.clock_out_at,
    },
  })

  return json({ ok: true })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
