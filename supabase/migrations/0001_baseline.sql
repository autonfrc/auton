-- AUTON baseline schema. Apply to a new Supabase project (npx supabase db push).
-- Every table has row-level security, and clients get nothing by default:
-- every grant below is explicit.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated, service_role;


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

CREATE TYPE public.channel_permission AS ENUM (
    'read_only',
    'messaging',
    'channel_lead'
);

CREATE TYPE public.channel_type AS ENUM (
    'team',
    'mentors',
    'leads',
    'standard',
    'announcements'
);

CREATE TYPE public.claim_status AS ENUM (
    'pending',
    'approved',
    'rejected'
);

CREATE TYPE public.claim_tier AS ENUM (
    'first_email',
    'official_channel',
    'manual_review'
);

CREATE TYPE public.join_code_type AS ENUM (
    'student',
    'mentor',
    'lead'
);

CREATE TYPE public.mod_status AS ENUM (
    'pending',
    'approved',
    'removed'
);

CREATE TYPE public.part_request_status AS ENUM (
    'pending',
    'ordered',
    'not_needed'
);

CREATE TYPE public.poll_type AS ENUM (
    'single',
    'multiple'
);

CREATE TYPE public.project_status AS ENUM (
    'planning',
    'in_progress',
    'complete',
    'on_hold'
);

CREATE TYPE public.rsvp_response AS ENUM (
    'yes',
    'no'
);

CREATE TYPE public.task_priority AS ENUM (
    'low',
    'medium',
    'high'
);

CREATE TYPE public.task_status AS ENUM (
    'not_started',
    'in_progress',
    'complete'
);

CREATE TYPE public.team_role AS ENUM (
    'student',
    'lead',
    'team_admin',
    'mentor',
    'pending_mentor'
);

CREATE TYPE public.team_status AS ENUM (
    'unclaimed',
    'active',
    'orphaned'
);

CREATE FUNCTION public.account_notice_kinds() RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select array['role_changed', 'permissions_changed', 'treasurer_appointed', 'mentor_offer']::text[]
$$;

CREATE FUNCTION public.activate_reclaimed_team() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.role = 'team_admin'::public.team_role then
    update public.teams set status = 'active'::public.team_status, orphaned_at = null
     where team_number = new.team_number and status = 'orphaned'::public.team_status;
    if found then
      insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
      values (new.user_id, 'team_reclaimed', 'team', new.team_number::text, '{}'::jsonb);
      delete from public.orphan_notices where team_number = new.team_number;
    end if;
  end if;
  return null;
end $$;

CREATE FUNCTION public.app_min_build() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select 5 $$;

CREATE FUNCTION public.apply_signup_membership(p_user uuid, p_team integer, p_role public.team_role, p_via text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  insert into public.team_members (team_number, user_id, role) values (p_team, p_user, p_role);
  if p_role = 'student'::public.team_role then
    insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
    values (p_user, 'team_join', 'team', p_team::text,
            jsonb_build_object('via', p_via, 'code_type', 'student', 'team_number', p_team));
  else
    insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
    values (p_user, 'team_join', 'team', p_team::text,
            jsonb_build_object('via', p_via, 'code_type', 'mentor', 'result', 'pending_mentor',
                               'adult_confirmed', true, 'team_number', p_team));
    insert into public.notifications (user_id, kind, payload, team_number)
    select tm.user_id, 'pending_mentor_request', jsonb_build_object('team_number', p_team, 'user_id', p_user), p_team
      from public.team_members tm
     where tm.team_number = p_team and tm.role = 'team_admin'::public.team_role;
  end if;
end $$;

CREATE FUNCTION public.approve_team_claim(p_claim uuid, p_token text, p_ip text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_claim   record;
  v_user    record;
  v_status  public.team_status;
  v_other   integer;
  v_type    text;
  v_code    text;
  v_bytes   bytea;
  v_try     integer;
  v_i       integer;
  v_done    boolean;
  v_constraint text;
begin
  if p_claim is null or p_token is null or p_token !~ '^[0-9a-f]{32}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_link');
  end if;

  select c.id, c.team_number, c.claimer_id, c.status, c.review_token, c.review_token_expires_at
    into v_claim
    from public.team_claims c
   where c.id = p_claim
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_claim.review_token is distinct from p_token then
    return jsonb_build_object('ok', false, 'code', 'invalid_link');
  end if;
  if v_claim.review_token_expires_at is null or v_claim.review_token_expires_at <= now() then
    return jsonb_build_object('ok', false, 'code', 'expired');
  end if;
  if v_claim.status <> 'pending'::public.claim_status then
    return jsonb_build_object('ok', false, 'code', 'already_processed');
  end if;

  select u.id, u.email_confirmed_at, u.deleted_at
    into v_user
    from auth.users u
   where u.id = v_claim.claimer_id;
  if not found or v_user.deleted_at is not null
     or not exists (select 1 from public.profiles p where p.id = v_claim.claimer_id) then
    return jsonb_build_object('ok', false, 'code', 'account_missing');
  end if;
  if v_user.email_confirmed_at is null then
    return jsonb_build_object('ok', false, 'code', 'account_unconfirmed');
  end if;

  select m.team_number into v_other
    from public.team_members m
   where m.user_id = v_claim.claimer_id
   limit 1;
  if found then
    return jsonb_build_object('ok', false, 'code', 'already_on_team', 'other_team', v_other);
  end if;

  select t.status into v_status
    from public.teams t
   where t.team_number = v_claim.team_number
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'team_missing');
  end if;
  if v_status = 'active'::public.team_status then
    return jsonb_build_object('ok', false, 'code', 'team_active');
  end if;

  begin
    insert into public.team_members (team_number, user_id, role, joined_at,
                                     perm_manage_schedule, perm_manage_projects_scouting,
                                     perm_manage_roster, perm_budget, perm_message_parents)
    values (v_claim.team_number, v_claim.claimer_id, 'team_admin'::public.team_role, now(),
            true, true, true, true, true);

    update public.teams
       set status = 'active'::public.team_status, orphaned_at = null
     where team_number = v_claim.team_number;

    if not exists (select 1 from public.join_codes j
                    where j.team_number = v_claim.team_number and j.active) then
      foreach v_type in array array['student', 'mentor'] loop
        v_done := false;
        for v_try in 1..5 loop
          v_code := public.new_join_code();
          begin
            insert into public.join_codes (team_number, code, type, active)
            values (v_claim.team_number, v_code, v_type::public.join_code_type, true);
            v_done := true;
            exit;
          exception when unique_violation then
            null;
          end;
        end loop;
        if not v_done then
          raise exception 'Could not generate a unique % join code for team %', v_type, v_claim.team_number;
        end if;
      end loop;
    end if;

    update public.team_claims
       set status = 'approved'::public.claim_status, review_token = null, decided_at = now()
     where id = v_claim.id;

    insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
    values (null, 'claim_decision', 'team_claim', v_claim.id::text,
            jsonb_build_object('status', 'approved', 'team_number', v_claim.team_number,
                               'tier', 'manual_review', 'reviewer_ip', p_ip)),
           (null, 'role_change', 'team', v_claim.team_number::text,
            jsonb_build_object('via', 'claim_approved', 'claim_id', v_claim.id,
                               'user_id', v_claim.claimer_id, 'role', 'team_admin'));
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'team_members_one_team_per_user' or v_constraint = 'team_members_pkey' then
      return jsonb_build_object('ok', false, 'code', 'already_on_team');
    elsif v_constraint = 'team_members_one_admin_per_team' then
      return jsonb_build_object('ok', false, 'code', 'team_active');
    end if;
    raise;
  end;

  return jsonb_build_object('ok', true, 'team_number', v_claim.team_number, 'claimer_id', v_claim.claimer_id);
end $_$;

CREATE FUNCTION public.archive_channel_messages() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  n int;
  n_files int;
begin
  if public.team_wipe_in_progress(old.team_number) then return old; end if;
  insert into public.message_archive (message_id, kind, team_number, channel_id, channel_name, author_id,
                                      body, attachment_id, sent_at, archived_at)
  select m.id, 'channel_deleted', old.team_number, null, old.name, m.author_id,
         m.body, m.attachment_id, m.created_at,
         now() - (row_number() over (order by m.created_at desc, m.id desc)) * interval '1 microsecond'
    from public.messages m
   where m.channel_id = old.id and not m.deleted
     and (m.body is not null or m.attachment_id is not null);
  get diagnostics n = row_count;
  select count(*) into n_files from public.messages m
   where m.channel_id = old.id and not m.deleted and m.attachment_id is not null;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values ((select auth.uid()), 'channel_deleted', 'channel', old.id::text,
          jsonb_build_object('team_number', old.team_number, 'channel_type', old.channel_type,
                             'messages', n, 'files', n_files));
  return old;
end $$;

CREATE FUNCTION public.archive_chat_file(p_file uuid, p_actor uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_team integer;
  n int;
begin
  select team_number into v_team from public.team_files where id = p_file for update;
  if v_team is null then return false; end if;
  insert into public.message_archive (message_id, kind, team_number, channel_id, channel_name, author_id, body, attachment_id, sent_at)
  select m.id, 'file_removed', c.team_number, m.channel_id, c.name, m.author_id, m.body, m.attachment_id, m.created_at
    from public.messages m join public.channels c on c.id = m.channel_id
   where m.attachment_id = p_file and not m.deleted;
  get diagnostics n = row_count;
  if n > 0 then
    update public.messages set attachment_id = null where attachment_id = p_file and not deleted;
    insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
    values (p_actor, 'chat_file_removed', 'team_file', p_file::text, jsonb_build_object('team_number', v_team, 'messages', n));
  end if;
  return exists (select 1 from public.message_archive a where a.attachment_id = p_file);
end $$;

CREATE FUNCTION public.archive_message_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_kind text;
begin
  if old.deleted then
    new.body := null;
    new.attachment_id := null;
    return new;
  end if;
  if new.deleted then
    v_kind := 'unsent';
  elsif new.body is distinct from old.body and old.body is not null then
    v_kind := 'edited';
  else
    return new;
  end if;
  insert into public.message_archive (message_id, kind, team_number, channel_id, channel_name, author_id,
                                      body, attachment_id, sent_at, archived_at)
  select old.id, v_kind, c.team_number, old.channel_id, c.name, old.author_id, old.body, old.attachment_id,
         old.created_at, now()
    from public.channels c where c.id = old.channel_id
  on conflict do nothing;
  if not found and not (v_kind = 'unsent'
                        and exists (select 1 from public.message_archive where message_id = old.id and kind = 'unsent')) then
    raise exception 'AUTON_ARCHIVE: the message could not be archived' using errcode = 'P0001';
  end if;
  if v_kind = 'unsent' then
    new.body := null;
    new.attachment_id := null;
  end if;
  return new;
end $$;

CREATE FUNCTION public.attendance_pin_status() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object('set', exists (select 1 from public.attendance_pins a where a.user_id = auth.uid()))
$$;

CREATE FUNCTION public.audit_message_unsend() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.deleted = true AND OLD.deleted = false THEN
    INSERT INTO audit_log (actor_id, action, subject_type, subject_id, detail)
    VALUES (
      NEW.author_id,
      'message_unsend',
      'message',
      NEW.id::text,
      jsonb_build_object('channel_id', NEW.channel_id)
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.audit_safety_contact_removed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (auth.uid(),
          case when tg_table_name = 'safety_contacts' then 'safety_contact_removed' else 'safety_outside_contact_removed' end,
          'team', old.team_number::text,
          case when tg_table_name = 'safety_contacts' then jsonb_build_object('user_id', to_jsonb(old) ->> 'user_id') else '{}'::jsonb end);
  return old;
end $$;

CREATE FUNCTION public.auditor_code_hash(p_code text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select encode(extensions.digest(upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex')
$$;

SET default_tablespace = '';

SET default_table_access_method = heap;

CREATE TABLE public.auditor_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    token_hash text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '7 days'::interval) NOT NULL,
    used_at timestamp with time zone,
    used_by uuid,
    revoked_at timestamp with time zone
);

CREATE FUNCTION public.auditor_invite_for(p_code text) RETURNS public.auditor_invites
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select i.* from public.auditor_invites i
    join public.teams t on t.team_number = i.team_number
   where i.token_hash = public.auditor_code_hash(p_code)
     and i.used_at is null and i.revoked_at is null and i.expires_at > now()
     and t.status = 'active'::public.team_status
     and (select count(*) from public.team_auditors a where a.team_number = i.team_number) < 2
$$;

CREATE FUNCTION public.auditor_signup() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_inv public.auditor_invites;
begin
  if coalesce(v_meta->>'signup_kind', '') <> 'auditor' then
    return new;
  end if;
  if coalesce(v_meta->>'adult_confirmed', '') <> 'true' then
    raise exception 'AUTON_SIGNUP_ADULT: auditors must confirm they are 18 or older' using errcode = 'P0001';
  end if;
  v_inv := public.auditor_invite_for(v_meta->>'auditor_code');
  if v_inv.id is null then
    raise exception 'AUTON_SIGNUP_AUDITOR_CODE: that auditor code is not valid' using errcode = 'P0001';
  end if;
  update public.auditor_invites set used_at = now() where id = v_inv.id and used_at is null;
  if not found then
    raise exception 'AUTON_SIGNUP_AUDITOR_CODE: that auditor code is not valid' using errcode = 'P0001';
  end if;
  insert into public.server_created_accounts (email, expires_at) values (lower(new.email), now() + interval '1 minute')
  on conflict (email) do update set expires_at = excluded.expires_at;
  insert into public.signup_auditors (user_id, team_number, invite_id) values (new.id, v_inv.team_number, v_inv.id);
  return new;
end $$;

CREATE FUNCTION public.auditor_signup_apply() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare s record;
begin
  if new.email_confirmed_at is null or (tg_op = 'UPDATE' and old.email_confirmed_at is not null) then
    return null;
  end if;
  select * into s from public.signup_auditors where user_id = new.id;
  if not found then
    return null;
  end if;
  begin
    update public.auditor_invites set used_by = new.id where id = s.invite_id;
    insert into public.team_auditors (team_number, user_id, invited_by)
    select s.team_number, new.id, i.created_by from public.auditor_invites i where i.id = s.invite_id
    union all
    select s.team_number, new.id, null where s.invite_id is null;
    insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
    values (new.id, 'auditor_added', 'team', s.team_number::text,
            jsonb_build_object('user_id', new.id, 'invite_id', s.invite_id, 'via', 'signup'));
  exception when others then
    raise warning 'auditor_signup_apply: % (%)', sqlerrm, sqlstate;
  end;
  delete from public.signup_auditors where user_id = new.id;
  return null;
end $$;

CREATE FUNCTION public.auto_close_signins() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  swept int;
begin
  if new.closed_at is not null and old.closed_at is null then
    update public.signins
       set clock_out_at = greatest(new.closed_at, clock_in_at),
           auto_closed  = true,
           clock_out_source = 'meeting_end'
     where meeting_id = new.id
       and clock_out_at is null;
    get diagnostics swept = row_count;
    insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
    values (auth.uid(), 'meeting_close', 'meeting', new.id::text,
            jsonb_build_object('team_number', new.team_number,
                               'closed_at',   new.closed_at,
                               'rows_swept',  swept));
  end if;
  return new;
end $$;

CREATE FUNCTION public.block_mentor_in_channel_members() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if exists (
    select 1 from public.channels c
    join public.team_members tm on tm.team_number = c.team_number
    where c.id = new.channel_id and tm.user_id = new.user_id
      and tm.role in ('team_admin', 'mentor')) then
    raise exception 'Adults are always implicit channel members; they are not added to channel_members.';
  end if;
  return new;
end $$;

CREATE FUNCTION public.block_mentor_in_idea_members() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if exists (
    select 1 from public.team_members
    where team_number = new.team_number and user_id = new.user_id
      and role in ('team_admin', 'mentor')) then
    raise exception 'Adults are always implicit Ideas editors; they are not added to idea_members.';
  end if;
  return new;
end $$;

CREATE FUNCTION public.caller_is_auditor() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.team_auditors where user_id = (select auth.uid()))
$$;

CREATE FUNCTION public.caller_on_row_team(p_table text, p_row jsonb) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_team integer;
  v_other integer;
  e record;
  v_parent jsonb;
begin
  if not exists (select 1 from pg_catalog.pg_trigger g
                  where g.tgrelid = pg_catalog.to_regclass('public.' || quote_ident(p_table))
                    and g.tgname = 'a00_current_member') then
    return false;
  end if;
  v_team := public.team_of_row(p_table, p_row);
  if v_team is null or not public.is_team_member(v_team) then
    return false;
  end if;
  for e in select x.*, pg_catalog.format_type(a.atttypid, a.atttypmod) pktype
             from public.team_cascade_edges() x
             join pg_catalog.pg_attribute a on a.attrelid = ('public.' || quote_ident(x.parent))::regclass and a.attname = x.pkcol
            where x.child = p_table and p_row ->> x.fkcol is not null loop
    execute pg_catalog.format('select to_jsonb(x) from public.%I x where x.%I = $1::%s limit 1', e.parent, e.pkcol, e.pktype)
      into v_parent using p_row ->> e.fkcol;
    if v_parent is not null then
      v_other := public.team_of_row(e.parent, v_parent);
      if v_other is not null and v_other <> v_team then
        return false;
      end if;
    end if;
  end loop;
  return true;
end $_$;

CREATE FUNCTION public.can_read_chat_file(p_file uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.messages m join public.channels c on c.id = m.channel_id
                  where m.attachment_id = p_file and not m.deleted and public.is_channel_member(m.channel_id)
                    and public.team_module_on_raw(c.team_number, public.channel_feature(c.channel_type::text)))
      or exists (select 1 from public.team_files f join public.channels c on c.id = f.context_id
                  where f.id = p_file and f.uploader_id = (select auth.uid())
                    and public.is_channel_member(f.context_id)
                    and public.team_module_on_raw(c.team_number, public.channel_feature(c.channel_type::text))
                    and not exists (select 1 from public.messages m where m.attachment_id = f.id and not m.deleted)
                    and not exists (select 1 from public.message_archive a where a.attachment_id = f.id))
$$;

CREATE FUNCTION public.can_read_team_object(p_name text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.team_files f
                  where f.storage_path = p_name and f.context <> 'chat'
                    and public.team_file_on_raw(f.team_number, f.context, f.context_id))
$$;

CREATE FUNCTION public.cancel_account_deletion_on_join() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  delete from public.account_deletion_schedule where user_id = new.user_id;
  return null;
end $$;

CREATE FUNCTION public.channel_feature(p_type text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select case p_type
    when 'announcements' then 'chat.announcements'
    when 'mentors' then 'chat.mentors'
    when 'team' then 'chat.team_leads'
    when 'leads' then 'chat.team_leads'
    else 'chat.channels' end
$$;

CREATE FUNCTION public.check_content_keywords() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  col  text;
  newv text;
  cat  text;
  jnew jsonb := to_jsonb(new);
  jold jsonb;
  hit  record;
  ctx  record;
  sh_col text;
  sh_phrase text;
  sh_text text;
begin
  if tg_op = 'UPDATE' then
    jold := to_jsonb(old);
  end if;

  foreach col in array tg_argv loop
    newv := jnew ->> col;
    if newv is null or newv = '' or (tg_op = 'UPDATE' and newv is not distinct from (jold ->> col)) then
      continue;
    end if;
    select * into hit from public.safety_text_check(newv);
    if hit.category = 'harassment' then
      select * into ctx from public.safety_row_context(tg_table_name, jnew);
      perform public.raise_safety_flag(ctx.team_number, ctx.author, 'harassment', hit.phrase, newv,
                                       tg_table_name, null, col, ctx.context - 'id', true);
      return null;
    elsif hit.category = 'self_harm' and sh_col is null then
      sh_col := col; sh_phrase := hit.phrase; sh_text := newv;
    end if;
  end loop;

  foreach col in array tg_argv loop
    newv := jnew ->> col;
    if newv is null or newv = '' or (tg_op = 'UPDATE' and newv is not distinct from (jold ->> col)) then
      continue;
    end if;
    cat := public.content_keyword_category(newv);
    if cat is not null then
      raise exception 'Content not allowed: %', cat
        using errcode = 'P0001', detail = 'column: ' || col;
    end if;
  end loop;

  if sh_col is not null then
    select * into ctx from public.safety_row_context(tg_table_name, jnew);
    perform public.raise_safety_flag(ctx.team_number, ctx.author, 'self_harm', sh_phrase, sh_text,
                                     tg_table_name, nullif(jnew ->> 'id', '')::uuid, sh_col, ctx.context, false);
  end if;
  return new;
end;
$$;

CREATE FUNCTION public.check_orphan() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_next   uuid;
  v_backup boolean;
begin
  if public.team_wipe_in_progress(old.team_number) then
    return null;
  end if;
  if old.role = 'team_admin' then
    select user_id, is_backup_admin into v_next, v_backup
      from public.team_members
     where team_number = old.team_number and role = 'mentor'
     order by is_backup_admin desc, joined_at, user_id
     limit 1;
    if v_next is not null then
      update public.team_members
         set role = 'team_admin', is_backup_admin = false,
             perm_manage_schedule = true, perm_manage_projects_scouting = true,
             perm_manage_roster = true, perm_budget = true, perm_message_parents = true
       where team_number = old.team_number and user_id = v_next;
      insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
      values (null, 'team_admin_auto_transferred', 'team', old.team_number::text,
              jsonb_build_object('to_user', v_next,
                                 'reason', case when v_backup then 'backup_admin' else 'longest_serving_mentor' end));
    end if;
  end if;

  if not exists (select 1 from public.team_members
                  where team_number = old.team_number and role = 'team_admin') then
    update public.teams set status = 'orphaned', orphaned_at = now()
     where team_number = old.team_number and status = 'active';
    if found then
      insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
      values (auth.uid(), 'orphan_transition', 'team', old.team_number::text,
              '{"reason":"no_team_admin"}'::jsonb);
    end if;
  end if;
  return null;
end $$;

CREATE FUNCTION public.checkin_candidates() RETURNS TABLE(team_number integer, timezone text, started_at timestamp with time zone, user_id uuid, role text, pending_mentor_names text[], unconfirmed_students integer, has_safety_contact boolean, has_backup_admin boolean, last_activity timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with scope as (
    select t.team_number, t.timezone
      from public.teams t
     where t.status::text = 'active' and not t.internal
      
  ), started as (
    select s.team_number,
           coalesce((select max(c.decided_at) from public.team_claims c
                      where c.team_number = s.team_number and c.status::text = 'approved'),
                    (select min(m.joined_at) from public.team_members m
                      where m.team_number = s.team_number and m.role::text = 'team_admin')) as at
      from scope s
  ), made as (
    select team_number, created_at as at from public.meetings
    union all select m.team_number, x.clock_in_at from public.signins x join public.meetings m on m.id = x.meeting_id
    union all select team_number, created_at from public.projects
    union all select p.team_number, k.created_at from public.project_tasks k join public.projects p on p.id = k.project_id
    union all select c.team_number, g.created_at from public.messages g join public.channels c on c.id = g.channel_id
    union all select team_number, created_at from public.announcements
    union all select team_number, created_at from public.scouting_entries
    union all select team_number, created_at from public.budget_expenses
    union all select team_number, created_at from public.budget_funding
    union all select team_number, created_at from public.team_files
    union all select team_number, created_at from public.build_log_entries
    union all select team_number, created_at from public.sub_teams where not coalesce(is_general, false)
  )
  select s.team_number, s.timezone, st.at, m.user_id, m.role::text,
         array(select coalesce(nullif(btrim(p.display_name), ''), 'A mentor')
                 from public.team_members x left join public.profiles p on p.id = x.user_id
                where x.team_number = s.team_number and x.role::text = 'pending_mentor'
                order by x.joined_at),
         (select count(*)::integer from public.signup_memberships sm join auth.users u on u.id = sm.user_id
           where sm.team_number = s.team_number and sm.role::text = 'student'
             and u.email_confirmed_at is null and u.deleted_at is null),
         exists (select 1 from public.safety_contacts x where x.team_number = s.team_number)
           or exists (select 1 from public.safety_outside_contacts x where x.team_number = s.team_number),
         exists (select 1 from public.team_members x where x.team_number = s.team_number and x.is_backup_admin),
         greatest((select max(made.at) from made where made.team_number = s.team_number),
                  (select max(x.joined_at) from public.team_members x
                    where x.team_number = s.team_number and x.role::text <> 'team_admin'),
                  st.at)
    from scope s
    join started st using (team_number)
    join public.team_members m on m.team_number = s.team_number and m.role::text in ('team_admin', 'mentor')
    left join public.notification_prefs np on np.user_id = m.user_id
   where case when m.role::text = 'team_admin'
              then not coalesce(np.prefs -> 'weekly_checkin' = 'false'::jsonb, false)
              else coalesce(np.prefs -> 'weekly_checkin' = 'true'::jsonb, false) end;
$$;

CREATE FUNCTION public.checkin_token_for(p_user uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v text;
begin
  insert into public.checkin_tokens (user_id) values (p_user) on conflict (user_id) do nothing;
  select token into v from public.checkin_tokens where user_id = p_user;
  return v;
end $$;

CREATE FUNCTION public.checkin_unsubscribe(p_token text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare v_user uuid;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return false; end if;
  select user_id into v_user from public.checkin_tokens where token = p_token;
  if v_user is null then return false; end if;
  insert into public.notification_prefs (user_id, prefs) values (v_user, '{"weekly_checkin": false}'::jsonb)
  on conflict (user_id) do update
    set prefs = coalesce(public.notification_prefs.prefs, '{}'::jsonb) || '{"weekly_checkin": false}'::jsonb;
  return true;
end $_$;

CREATE FUNCTION public.claim_review_on_confirm() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_url text;
  v_key text;
begin
  if old.email_confirmed_at is not null or new.email_confirmed_at is null then
    return null;
  end if;
  begin
    if not exists (select 1 from public.team_claims c
                    where c.claimer_id = new.id and c.status = 'pending'::public.claim_status
                      and c.review_token is null) then
      return null;
    end if;
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'auton_functions_url' limit 1;
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'DB_TRIGGER_KEY' limit 1;
    if v_url is null or v_key is null or v_key = '' then
      return null;
    end if;
    perform net.http_post(
      url := rtrim(v_url, '/') || '/account-lifecycle',
      body := jsonb_build_object('mode', 'claim_new', 'user_id', new.id),
      headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'),
      timeout_milliseconds := 10000
    );
  exception when others then
    null;
  end;
  return null;
end $$;

CREATE FUNCTION public.cleanup_on_team_member_removed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform pg_catalog.set_config('auton.team_cleanup', old.team_number::text, true);
  delete from public.sub_team_members
   where team_number = old.team_number and user_id = old.user_id;
  delete from public.channel_members cm
   using public.channels c
   where cm.channel_id = c.id
     and c.team_number = old.team_number
     and cm.user_id = old.user_id;
  update public.project_tasks t
     set assignee_id = null
    from public.projects p
   where t.project_id = p.id
     and p.team_number = old.team_number
     and t.assignee_id = old.user_id;
  delete from public.scouting_assignments
   where team_number = old.team_number and scout_id = old.user_id;
  delete from public.safety_contacts
   where team_number = old.team_number and user_id = old.user_id;
  delete from public.notifications
   where team_number = old.team_number and user_id = old.user_id;
  delete from public.parent_contacts
   where team_number = old.team_number and student_user_id = old.user_id;
  delete from public.idea_members
   where team_number = old.team_number and user_id = old.user_id;
  perform public.kiosk_end(k.id, auth.uid(), 'stopped')
     from public.kiosk_sessions k
    where k.team_number = old.team_number and k.started_by = old.user_id and k.ended_at is null;
  update public.signins s
     set clock_out_at = greatest(now(), s.clock_in_at + interval '1 second')
    from public.meetings m
   where m.id = s.meeting_id and m.team_number = old.team_number
     and s.user_id = old.user_id and s.clock_out_at is null;
  perform pg_catalog.set_config('auton.team_cleanup', '', true);
  return old;
end $$;

CREATE FUNCTION public.clear_build_log_project_ref() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.build_log_entries
     set project_ids = array_replace(project_ids, OLD.id, null)
   where project_ids @> array[OLD.id];
  return OLD;
end;
$$;

CREATE FUNCTION public.clear_event_replay(p_team integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not public.event_replay_allowed(p_team) then
    raise exception 'AUTON_REPLAY: only support, on an internal team' using errcode = '42501';
  end if;
  delete from public.event_replays where team_number = p_team;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values ((select auth.uid()), 'event_replay_cleared', 'team', p_team::text, '{}'::jsonb);
end $$;

CREATE FUNCTION public.clear_reactions_on_unsend() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.deleted AND NOT OLD.deleted THEN
    DELETE FROM public.message_reactions WHERE message_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.clear_student_lead_on_role_change() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if new.role is distinct from 'student'::public.team_role then
    new.is_student_lead := false;
  end if;
  return new;
end $$;

CREATE FUNCTION public.clock_in_with_code(p_code text, p_location uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_uid     uuid := (select auth.uid());
  v_code    text := upper(btrim(coalesce(p_code, '')));
  v_team    integer;
  v_meeting uuid;
  v_fails   integer;
  v_start   timestamptz;
  v_id      uuid;
  v_choice  text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;

  select team_number into v_team from public.team_members
   where user_id = v_uid and role = 'student';
  if v_team is null then
    if exists (select 1 from public.team_members where user_id = v_uid and role in ('team_admin', 'mentor')) then
      return jsonb_build_object('ok', false, 'error', 'adults_do_not_clock_in');
    end if;
    return jsonb_build_object('ok', false, 'error', 'not_a_student');
  end if;
  if public.team_is_read_only(v_team) then
    return jsonb_build_object('ok', false, 'error', 'read_only');
  end if;

  select failures, window_start into v_fails, v_start
    from public.clock_in_attempts where user_id = v_uid for update;
  if v_start is not null and v_start > now() - interval '15 minutes' and v_fails >= 10 then
    return jsonb_build_object('ok', false, 'error', 'slow_down',
      'retry_after', ceil(extract(epoch from (v_start + interval '15 minutes' - now())))::int);
  end if;

  if v_code ~ '^[A-Z0-9]{6}$' then
    select mc.meeting_id into v_meeting
      from public.meeting_codes mc
      join public.meetings m on m.id = mc.meeting_id
     where mc.code = v_code and mc.active and m.team_number = v_team and m.closed_at is null
       and m.kind = 'meeting'
     order by mc.generated_at desc
     limit 1;
  end if;

  if v_meeting is null then
    insert into public.clock_in_attempts as a (user_id, window_start, failures)
    values (v_uid, now(), 1)
    on conflict (user_id) do update set
      failures     = case when a.window_start > now() - interval '15 minutes' then a.failures + 1 else 1 end,
      window_start = case when a.window_start > now() - interval '15 minutes' then a.window_start else now() end;
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;

  if exists (select 1 from public.signins
              where meeting_id = v_meeting and user_id = v_uid and clock_out_at is null) then
    return jsonb_build_object('ok', false, 'error', 'already_in', 'meeting_id', v_meeting);
  end if;

  perform public.close_due_open_signins(v_team, v_uid);
  if exists (select 1 from public.signins si join public.meetings m on m.id = si.meeting_id
              where m.team_number = v_team and m.kind = 'open'
                and si.user_id = v_uid and si.clock_out_at is null) then
    return jsonb_build_object('ok', false, 'error', 'in_open_hours');
  end if;

  v_choice := public.location_choice(v_team, p_location);
  if v_choice <> 'ok' then
    return jsonb_build_object('ok', false, 'error', v_choice);
  end if;

  insert into public.signins (meeting_id, user_id, location_id, clock_in_at, source)
  values (v_meeting, v_uid, p_location, now(), 'code')
  returning id into v_id;
  delete from public.clock_in_attempts where user_id = v_uid;
  return jsonb_build_object('ok', true, 'meeting_id', v_meeting, 'signin_id', v_id);
end $_$;

CREATE FUNCTION public.close_due_meetings() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare n integer;
begin
  perform public.close_due_open_signins();
  update public.meetings m
     set closed_at = public.meeting_close_time(m)
   where m.closed_at is null
     and m.kind = 'meeting'
     and public.meeting_close_time(m) <= now();
  get diagnostics n = row_count;
  return n;
end $$;

CREATE FUNCTION public.close_due_open_signins(p_team integer DEFAULT NULL::integer, p_user uuid DEFAULT NULL::uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  r       record;
  v_due   timestamptz;
  v_n     integer := 0;
  v_teams jsonb := '{}'::jsonb;
begin
  for r in
    select s.id, s.clock_in_at, m.team_number, m.ends_at, st.max_minutes, st.forgot_policy
      from public.signins s
      join public.meetings m on m.id = s.meeting_id
      cross join lateral public.open_kiosk_settings_of(m.team_number) st
     where m.kind = 'open' and s.clock_out_at is null
       and (p_team is null or m.team_number = p_team)
       and (p_user is null or s.user_id = p_user)
       and least(m.ends_at, s.clock_in_at + make_interval(mins => st.max_minutes)) <= now()
       for update of s
  loop
    v_due := least(r.ends_at, r.clock_in_at + make_interval(mins => r.max_minutes));
    update public.signins
       set clock_out_at = case when r.forgot_policy = 'count' then v_due else clock_in_at end,
           clock_out_source = case when v_due = r.ends_at then 'open_cutoff' else 'open_max' end,
           auto_closed = true,
           needs_review = true
     where id = r.id;
    v_n := v_n + 1;
    v_teams := jsonb_set(v_teams, array[r.team_number::text],
                         to_jsonb(coalesce((v_teams ->> r.team_number::text)::integer, 0) + 1));
  end loop;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  select null, 'open_hours_close', 'team', t.key,
         jsonb_build_object('team_number', t.key::integer, 'closed', t.value::integer)
    from jsonb_each_text(v_teams) t;
  update public.meetings m
     set closed_at = m.ends_at
   where m.kind = 'open' and m.closed_at is null and m.ends_at <= now()
     and (p_team is null or m.team_number = p_team)
     and not exists (select 1 from public.signins s where s.meeting_id = m.id and s.clock_out_at is null);
  return v_n;
end $$;

CREATE FUNCTION public.content_keyword_category(t text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $_$
begin
  return null;
end
$_$;

CREATE FUNCTION public.create_auditor_invite(p_team integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_code text := '';
  v_chars constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_bytes bytea := extensions.gen_random_bytes(10);
  i int;
  v_id uuid;
begin
  if not public.is_team_admin(p_team) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed');
  end if;
  if public.team_is_read_only(p_team) then
    return jsonb_build_object('ok', false, 'error', 'read_only');
  end if;
  if (select count(*) from public.team_auditors where team_number = p_team) >= 2 then
    return jsonb_build_object('ok', false, 'error', 'limit');
  end if;
  if (select count(*) from public.auditor_invites
       where team_number = p_team and used_at is null and revoked_at is null and expires_at > now()) >= 2 then
    return jsonb_build_object('ok', false, 'error', 'too_many_invites');
  end if;
  for i in 0..9 loop
    v_code := v_code || substr(v_chars, 1 + (get_byte(v_bytes, i) % length(v_chars)), 1);
  end loop;
  insert into public.auditor_invites (team_number, token_hash, created_by)
  values (p_team, public.auditor_code_hash(v_code), (select auth.uid()))
  returning id into v_id;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values ((select auth.uid()), 'auditor_invite_created', 'team', p_team::text, jsonb_build_object('invite_id', v_id));
  return jsonb_build_object('ok', true, 'code', v_code, 'invite_id', v_id);
end $$;

CREATE FUNCTION public.day_plan_member_removed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  delete from public.day_plan_people p where p.team_number = old.team_number and p.user_id = old.user_id;
  return old;
end $$;

CREATE FUNCTION public.day_plan_people_check() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not exists (select 1 from public.day_plan_blocks b
                  where b.id = new.block_id and b.team_number = new.team_number) then
    raise exception 'AUTON_DAY_PLAN: that block is not on this team' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.team_members m
                  where m.team_number = new.team_number and m.user_id = new.user_id
                    and m.role <> 'pending_mentor'::public.team_role) then
    raise exception 'AUTON_DAY_PLAN: only current team members can be assigned' using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.discard_form_draft(p_team integer, p_season integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if auth.uid() is null or not public.has_team_perm(p_team, 'manage_projects_scouting') then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  delete from public.match_form_versions where team_number = p_team and season = p_season and status = 'draft';
  return jsonb_build_object('ok', true);
end $$;

CREATE FUNCTION public.drop_student_notice_when_off() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not (new.kind = any (public.account_notice_kinds()))
     and not public.student_notices_on_raw(new.team_number, new.user_id) then
    return null;
  end if;
  return new;
end $$;

CREATE FUNCTION public.enforce_assignment_scout_dismiss() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if auth.role() = 'service_role'
     or nullif(current_setting('request.jwt.claims', true), '') is null then
    return new;
  end if;
  if public.has_team_perm(new.team_number, 'manage_projects_scouting') then
    return new;
  end if;
  if new.scout_id    != old.scout_id
     or new.team_number != old.team_number
     or new.event_key   != old.event_key
     or new.match_key   != old.match_key
     or new.target_team != old.target_team
     or old.status != 'active'
     or new.status != 'dismissed' then
    raise exception 'Scouts may only dismiss their own active assignment; no other changes allowed';
  end if;
  return new;
end $$;

CREATE FUNCTION public.enforce_client_columns() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_col text;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  foreach v_col in array tg_argv loop
    v_old := v_old - v_col;
    v_new := v_new - v_col;
  end loop;
  if v_old is distinct from v_new then
    select k into v_col from jsonb_object_keys(v_new) k
     where (v_old -> k) is distinct from (v_new -> k) limit 1;
    raise exception 'AUTON_LOCKED_COLUMN: % cannot be changed', v_col using errcode = '42501';
  end if;
  return new;
end $$;

CREATE FUNCTION public.enforce_invite_link_cap() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if (select count(*) from invite_links where team_number = new.team_number) >= 10 then
    raise exception 'Team % already has the maximum of 10 invite links; delete one first', new.team_number
      using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.event_replay_allowed(p_team integer) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_admin)
     and public.is_team_member(p_team)
     and exists (select 1 from public.teams t where t.team_number = p_team and t.internal)
$$;

CREATE FUNCTION public.event_replay_internal_only() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not exists (select 1 from public.teams t where t.team_number = new.team_number and t.internal) then
    raise exception 'AUTON_REPLAY: event replay is only for internal test teams' using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.expire_kiosk_sessions() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  r record;
  n integer := 0;
begin
  if nullif(current_setting('request.jwt.claims', true), '') is not null
     and auth.role() <> 'service_role' then
    raise exception 'expire_kiosk_sessions is server-only' using errcode = '42501';
  end if;
  for r in
    select k.id
      from public.kiosk_sessions k
      left join public.meetings m on m.id = k.meeting_id
      join public.teams t on t.team_number = k.team_number
     where k.ended_at is null
       and (t.status <> 'active'::public.team_status
            or (k.mode = 'open' and now() >= k.expires_at)
            or (k.mode = 'meeting'
                and (m.closed_at is not null
                     or now() >= (select w.closes_at from public.kiosk_window(m.starts_at, m.started_at, m.ends_at) w))))
  loop
    if public.kiosk_end(r.id, null, 'expired') then
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

CREATE FUNCTION public.force_pending_on_insert() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if nullif(current_setting('request.jwt.claims', true), '') is null
     or auth.role() = 'service_role' then
    return new;
  end if;
  new.mod_status = 'pending';
  return new;
end $$;

CREATE FUNCTION public.get_scout_signing_key() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_uid uuid := auth.uid(); v_key text;
begin
  if v_uid is null then return null; end if;
  select key into v_key from public.scout_signing_keys where user_id = v_uid;
  if v_key is null then
    insert into public.scout_signing_keys (user_id, key)
    values (v_uid, encode(extensions.gen_random_bytes(32), 'hex'))
    on conflict (user_id) do nothing;
    select key into v_key from public.scout_signing_keys where user_id = v_uid;
  end if;
  return v_key;
end $$;

CREATE FUNCTION public.guard_current_member() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if current_user in ('authenticated', 'anon') then
    if (tg_op <> 'INSERT' and not public.caller_on_row_team(tg_table_name, to_jsonb(old)))
       or (tg_op <> 'DELETE' and not public.caller_on_row_team(tg_table_name, to_jsonb(new))) then
      raise exception 'Only a current member of this team can change this.' using errcode = '42501';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

CREATE FUNCTION public.guard_member_not_auditor() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if exists (select 1 from public.team_auditors where user_id = new.user_id) then
    raise exception 'AUTON_AUDITOR_JOIN: an auditor cannot join a team' using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.guard_orphaned_team() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_row  jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_team integer;
begin
  v_team := public.team_of_row(tg_table_name, v_row);
  if v_team is null or not public.team_is_read_only(v_team) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if coalesce(current_setting('auton.team_cleanup', true), '') = v_team::text then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_table_name = 'team_members' then
    if tg_op = 'DELETE' then
      if old.user_id = auth.uid() or nullif(current_setting('request.jwt.claims', true), '') is null
         or auth.role() = 'service_role' then
        perform pg_catalog.set_config('auton.team_cleanup', v_team::text, true);
        return old;
      end if;
      raise exception 'AUTON_TEAM_READ_ONLY: Team % has no adult, so it is read-only until an authorized adult reclaims it.', v_team
        using errcode = 'P0001';
    end if;
    if tg_op = 'INSERT' then
      if new.role = 'team_admin'::public.team_role then
        return new;
      end if;
      raise exception 'AUTON_TEAM_READ_ONLY: Team % has no adult and is not taking new members.', v_team
        using errcode = 'P0001';
    end if;
  end if;

  if nullif(current_setting('request.jwt.claims', true), '') is null or auth.role() = 'service_role' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  raise exception 'AUTON_TEAM_READ_ONLY: Team % has no adult, so it is read-only until an authorized adult reclaims it.', v_team
    using errcode = 'P0001';
end $$;

CREATE FUNCTION public.guard_safety_contact() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not exists (select 1 from public.team_members
                  where team_number = new.team_number and user_id = new.user_id and role = 'mentor') then
    raise exception 'A safety contact must be an approved adult mentor on this team.' using errcode = 'P0001';
  end if;
  new.added_by := coalesce(auth.uid(), new.added_by);
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (auth.uid(), 'safety_contact_added', 'team', new.team_number::text, jsonb_build_object('user_id', new.user_id));
  return new;
end $$;

CREATE FUNCTION public.guard_safety_flag_update() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if nullif(current_setting('request.jwt.claims', true), '') is not null and auth.role() <> 'service_role' then
    if (to_jsonb(new) - 'status' - 'note' - 'handled_by' - 'handled_at')
       is distinct from (to_jsonb(old) - 'status' - 'note' - 'handled_by' - 'handled_at') then
      raise exception 'Only the status and the note of a safety flag can be changed.' using errcode = '42501';
    end if;
    if new.status = 'open' and old.status <> 'open' then
      raise exception 'A handled safety flag cannot be reopened.' using errcode = 'P0001';
    end if;
  end if;
  if new.status is distinct from old.status or new.note is distinct from old.note then
    new.handled_by := coalesce(auth.uid(), new.handled_by);
    new.handled_at := now();
    insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
    values (auth.uid(), 'safety_flag_updated', 'safety_flag', new.id::text,
            jsonb_build_object('team_number', new.team_number, 'from', old.status, 'to', new.status,
                               'note_changed', new.note is distinct from old.note));
  end if;
  return new;
end $$;

CREATE FUNCTION public.guard_safety_outside_contact() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if (select count(*) from public.safety_outside_contacts where team_number = new.team_number) >= 3 then
    raise exception 'A team can have at most three outside safety addresses.' using errcode = 'P0001';
  end if;
  new.added_by := coalesce(auth.uid(), new.added_by);
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (auth.uid(), 'safety_outside_contact_added', 'team', new.team_number::text, '{}'::jsonb);
  return new;
end $$;

CREATE FUNCTION public.guard_task_member_update() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_team int;
begin
  if nullif(current_setting('request.jwt.claims', true), '') is null
     or auth.role() = 'service_role' then
    return new;
  end if;
  select p.team_number into v_team from public.projects p where p.id = old.project_id;
  if public.has_team_perm(v_team, 'manage_projects_scouting') then
    return new;
  end if;
  if (to_jsonb(new) - 'status' - 'updated_at') is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
    raise exception 'Members can only change a task''s status' using errcode = '42501';
  end if;
  return new;
end $$;

CREATE FUNCTION public.guard_team_auditor() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if exists (select 1 from public.team_members where user_id = new.user_id) then
    raise exception 'AUTON_AUDITOR_MEMBER: a team member cannot be an auditor' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext('team_auditors'), new.team_number);
  if (select count(*) from public.team_auditors where team_number = new.team_number) >= 2 then
    raise exception 'AUTON_AUDITOR_LIMIT: a team can have at most two auditors' using errcode = 'P0001';
  end if;
  delete from public.account_deletion_schedule where user_id = new.user_id;
  return new;
end $$;

CREATE FUNCTION public.guard_team_member_access() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if nullif(current_setting('request.jwt.claims', true), '') is null
     or auth.role() = 'service_role' then
    return new;
  end if;
  if new.role is distinct from old.role
     or new.team_number is distinct from old.team_number
     or new.user_id is distinct from old.user_id
     or new.joined_at is distinct from old.joined_at
     or new.perm_manage_schedule is distinct from old.perm_manage_schedule
     or new.perm_manage_projects_scouting is distinct from old.perm_manage_projects_scouting
     or new.perm_manage_roster is distinct from old.perm_manage_roster
     or new.perm_budget is distinct from old.perm_budget
     or new.perm_message_parents is distinct from old.perm_message_parents
     or new.is_backup_admin is distinct from old.is_backup_admin
     or new.is_student_lead is distinct from old.is_student_lead
     or new.mentor_offered_at is distinct from old.mentor_offered_at
     or new.mentor_offered_by is distinct from old.mentor_offered_by then
    raise exception 'Roles and permissions are changed by the team admin in Roster.'
      using errcode = '42501';
  end if;
  return new;
end $$;

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_meta     jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_kind     text  := coalesce(v_meta->>'signup_kind', '');
  v_raw      text;
  v_verified timestamptz;
  v_first    text := left(nullif(trim(coalesce(v_meta->>'first_name', '')), ''), 100);
  v_last     text := left(nullif(trim(coalesce(v_meta->>'last_name',  '')), ''), 100);
  v_name     text := left(coalesce(nullif(trim(v_meta->>'display_name'), ''), 'New Member'), 100);
  v_code     text;
  v_team     integer;
  v_status   public.team_status;
  v_link     record;
  v_org      text;
  v_title    text;
  v_link_url text;
  v_note     text;
  v_school   text;
  v_claim    uuid;
  v_via      text := 'signup_mentor_code';
begin
  v_raw := v_meta->>'age_verified_at';
  begin
    v_verified := v_raw::timestamptz;
  exception when others then
    v_verified := null;
  end;
  if v_verified is null
     or v_verified > now() + interval '1 hour'
     or v_verified < now() - interval '7 days' then
    v_verified := now();
  end if;

  insert into public.profiles (id, display_name, age_verified_at, first_name, last_name)
  values (new.id, v_name, v_verified, v_first, v_last);

  insert into public.notification_prefs (user_id, prefs)
  values (new.id,
    '{"meetings":true,"announcements":true,"board_replies":false,"board_mentions":false,"dms":false,"team_activity":false}'::jsonb);

  if v_kind = 'student' then
    v_code := upper(regexp_replace(coalesce(v_meta->>'join_code', ''), '\s', '', 'g'));
    select jc.team_number into v_team
      from public.join_codes jc
      join public.teams t on t.team_number = jc.team_number
     where jc.code = v_code and jc.type = 'student'::public.join_code_type and jc.active
       and t.status = 'active'::public.team_status;
    if v_team is null then
      raise exception 'AUTON_SIGNUP_STUDENT_CODE: that join code is not valid' using errcode = 'P0001';
    end if;
    if new.email_confirmed_at is not null then
      perform public.apply_signup_membership(new.id, v_team, 'student'::public.team_role, 'signup');
    else
      insert into public.signup_memberships (user_id, team_number, role, via)
      values (new.id, v_team, 'student'::public.team_role, 'signup');
    end if;

  elsif v_kind = 'mentor' then
    if coalesce(v_meta->>'adult_confirmed', '') <> 'true' then
      raise exception 'AUTON_SIGNUP_ADULT: mentors must confirm they are 18 or older' using errcode = 'P0001';
    end if;

    if coalesce(v_meta->>'invite_token', '') <> '' then
      select l.id, l.team_number, l.used_at, l.used_by, l.purpose, l.created_by, l.skip_referral_email
        into v_link
        from public.invite_links l
       where l.token = v_meta->>'invite_token';
      if v_link.id is null
         or v_link.purpose <> 'mentor_invite'
         or v_link.used_at is null
         or v_link.used_at < now() - interval '36 hours'
         or v_link.used_by is not null
         or v_link.team_number::text <> coalesce(v_meta->>'team_number', '') then
        raise exception 'AUTON_SIGNUP_INVITE: that invite link is not valid any more' using errcode = 'P0001';
      end if;
      update public.invite_links set used_by = new.id where id = v_link.id;
      v_via := 'signup_invite_link';
      v_team := v_link.team_number;
      if not v_link.skip_referral_email then
        insert into public.invite_referrals (referrer_id, redeemed_by_name, team_number, redeemed_at)
        values (v_link.created_by, v_name, v_team, now());
        update public.profiles
           set invite_redemptions_count = coalesce(invite_redemptions_count, 0) + 1
         where id = v_link.created_by;
      end if;
    else
      v_code := upper(regexp_replace(coalesce(v_meta->>'mentor_code', ''), '\s', '', 'g'));
      select jc.team_number into v_team
        from public.join_codes jc
       where jc.code = v_code and jc.type = 'mentor'::public.join_code_type and jc.active;
      if v_team is null then
        raise exception 'AUTON_SIGNUP_MENTOR_CODE: that mentor code is not valid' using errcode = 'P0001';
      end if;
    end if;

    select status into v_status from public.teams where team_number = v_team;
    if v_status is distinct from 'active'::public.team_status then
      raise exception 'AUTON_SIGNUP_MENTOR_CODE: that team is not taking new members' using errcode = 'P0001';
    end if;

    if new.email_confirmed_at is not null then
      perform public.apply_signup_membership(new.id, v_team, 'pending_mentor'::public.team_role, v_via);
    else
      insert into public.signup_memberships (user_id, team_number, role, via)
      values (new.id, v_team, 'pending_mentor'::public.team_role, v_via);
    end if;

  elsif v_kind = 'team_admin' then
    begin
      v_team := (v_meta->>'team_number')::integer;
    exception when others then
      v_team := null;
    end;
    if coalesce(v_meta->>'adult_confirmed', '') <> 'true'
       or coalesce(v_meta->>'administration_aware', '') <> 'true' then
      raise exception 'AUTON_SIGNUP_ADMIN_CONFIRM: both confirmations are required' using errcode = 'P0001';
    end if;
    v_org      := nullif(trim(coalesce(v_meta->>'organization', '')), '');
    v_title    := nullif(trim(coalesce(v_meta->>'title', '')), '');
    v_link_url := nullif(trim(coalesce(v_meta->>'verification_link', '')), '');
    v_note     := nullif(trim(coalesce(v_meta->>'note', '')), '');
    v_school   := nullif(lower(trim(coalesce(v_meta->>'school_email', ''))), '');
    if v_org is null or v_title is null or v_link_url is null or v_note is null
       or length(v_org) > 120 or length(v_title) > 80 or length(v_link_url) > 300
       or length(v_note) > 500 or length(coalesce(v_school, '')) > 254
       or (v_school is not null and v_school !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
      raise exception 'AUTON_SIGNUP_ADMIN_FIELDS: a required field is missing or too long' using errcode = 'P0001';
    end if;

    select status into v_status from public.teams where team_number = v_team;
    if v_status is null or v_status = 'active'::public.team_status then
      raise exception 'AUTON_SIGNUP_ADMIN_TEAM: that team cannot be claimed' using errcode = 'P0001';
    end if;

    insert into public.team_claims (team_number, claimer_id, tier, status, hint_email, details)
    values (v_team, new.id, 'manual_review'::public.claim_tier, 'pending'::public.claim_status,
            coalesce(v_school, lower(new.email)),
            jsonb_build_object(
              'via', 'signup',
              'name', v_name,
              'organization', v_org,
              'title', v_title,
              'school_email', v_school,
              'contact_email', coalesce(v_school, lower(new.email)),
              'verification_link', v_link_url,
              'note', v_note,
              'adult_confirmed_at', now(),
              'administration_aware_at', now()))
    returning id into v_claim;
    insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
    values (new.id, 'claim_submitted', 'team', v_team::text,
            jsonb_build_object('tier', 'manual_review', 'claim_id', v_claim, 'via', 'signup',
                               'contact_domain', split_part(coalesce(v_school, new.email), '@', 2)));

  elsif exists (select 1 from public.server_created_accounts s
                 where s.email = lower(new.email) and s.expires_at > now()) then
    delete from public.server_created_accounts where email = lower(new.email);

  else
    raise exception 'AUTON_SIGNUP_KIND: sign up as a team admin, a mentor or a student' using errcode = 'P0001';
  end if;

  return new;
end $_$;

CREATE FUNCTION public.handle_owner_account_deletion() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  return old;
end $$;

CREATE FUNCTION public.has_team_perm(p_team integer, p_perm text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.team_members tm
    where tm.team_number = p_team and tm.user_id = auth.uid()
      and (tm.role in ('team_admin', 'mentor')
           or (tm.role = 'student' and tm.is_student_lead and case p_perm
                 when 'manage_schedule'          then tm.perm_manage_schedule
                 when 'manage_projects_scouting' then tm.perm_manage_projects_scouting
                 when 'manage_roster'            then tm.perm_manage_roster
                 when 'budget'                   then tm.perm_budget
                 when 'message_parents'          then tm.perm_message_parents
                 else false end)));
$$;

CREATE FUNCTION public.hide_history_on_team_reset() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.status = 'unclaimed'::public.team_status and old.status is distinct from new.status then
    update public.membership_history set team_visible = false
     where team_number = new.team_number and team_visible;
  end if;
  return null;
end $$;

CREATE FUNCTION public.import_scouting_entries(p_entries jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid     uuid := auth.uid();
  v_team    integer;
  e         jsonb;
  v_added   integer := 0;
  v_already integer := 0;
  v_refused integer := 0;
  v_client  uuid;
  v_scout   uuid;
  v_mode    text;
  v_key     text;
  v_msg     text;
  v_rows    integer;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  select tm.team_number into v_team from public.team_members tm
   where tm.user_id = v_uid and tm.role <> 'pending_mentor' limit 1;
  if v_team is null or not (public.is_team_adult(v_team) or public.has_team_perm(v_team, 'manage_projects_scouting')) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) > 200 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  for e in select * from jsonb_array_elements(p_entries) loop
    begin
      v_client := (e->>'client_id')::uuid;
      v_scout := (e->>'scout_id')::uuid;
      v_mode := e->>'scout_mode';
      if v_client is null or v_scout is null or e->>'d' is null or e->>'sig' is null
         or v_mode is null or v_mode not in ('assigned', 'structured', 'free')
         or (e->>'team_number')::integer is distinct from v_team
         or not exists (select 1 from public.team_members tm
                         where tm.team_number = v_team and tm.user_id = v_scout and tm.role <> 'pending_mentor') then
        v_refused := v_refused + 1;
        continue;
      end if;
      select key into v_key from public.scout_signing_keys where user_id = v_scout;
      v_msg := concat_ws('|', v_client::text, v_scout::text, v_team::text, e->>'season', e->>'event_key', e->>'match_key',
                         e->>'target_team', coalesce(e->>'form_version_id', ''), v_mode, e->>'d');
      if v_key is null or lower(e->>'sig') is distinct from
         encode(extensions.hmac(convert_to(v_msg, 'UTF8'), decode(v_key, 'hex'), 'sha256'), 'hex') then
        v_refused := v_refused + 1;
        continue;
      end if;
      if jsonb_typeof((e->>'d')::jsonb) <> 'object' then v_refused := v_refused + 1; continue; end if;
      insert into public.scouting_entries
        (team_number, season, event_key, match_key, target_team, scout_id, data, scout_mode, form_version_id, client_id)
      values
        (v_team, (e->>'season')::integer, e->>'event_key', e->>'match_key', (e->>'target_team')::integer,
         v_scout, (e->>'d')::jsonb, v_mode, nullif(e->>'form_version_id', '')::uuid, v_client)
      on conflict (scout_id, client_id) do nothing;
      get diagnostics v_rows = row_count;
      if v_rows = 1 then v_added := v_added + 1;
      elsif exists (select 1 from public.scouting_entries where scout_id = v_scout and client_id = v_client) then v_already := v_already + 1;
      else v_refused := v_refused + 1;
      end if;
    exception
      when unique_violation then v_already := v_already + 1;
      when others then v_refused := v_refused + 1;
    end;
  end loop;

  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (v_uid, 'scouting_import', 'team', v_team::text,
          jsonb_build_object('added', v_added, 'already', v_already, 'refused', v_refused));
  return jsonb_build_object('ok', true, 'added', v_added, 'already', v_already, 'refused', v_refused);
end $$;

CREATE FUNCTION public.is_channel_auditor(p_channel uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.channels c
                   join public.team_auditors a on a.team_number = c.team_number
                  where c.id = p_channel and a.user_id = (select auth.uid()))
$$;

CREATE FUNCTION public.is_channel_member(p_channel_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.channels c
    join public.team_members tm on tm.team_number = c.team_number
    where c.id = p_channel_id and tm.user_id = auth.uid()
      and (
        (c.channel_type = 'mentors' and tm.role in ('team_admin', 'mentor'))
        or (c.channel_type = 'leads' and (tm.role in ('team_admin', 'mentor')
              or (tm.role = 'student' and tm.is_student_lead)))
        or (c.channel_type = 'announcements' and tm.role in ('team_admin', 'mentor', 'student'))
        or (c.channel_type in ('team', 'standard') and tm.role in ('team_admin', 'mentor'))
        or (c.channel_type in ('team', 'standard') and tm.role = 'student' and exists (
              select 1 from public.channel_members cm
               where cm.channel_id = p_channel_id and cm.user_id = auth.uid()))
      ));
$$;

CREATE FUNCTION public.is_channel_sender(p_channel_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.channels c
    join public.team_members tm on tm.team_number = c.team_number
    where c.id = p_channel_id and tm.user_id = auth.uid()
      and (
        (c.channel_type = 'mentors' and tm.role in ('team_admin', 'mentor'))
        or (c.channel_type = 'leads' and (tm.role in ('team_admin', 'mentor')
              or (tm.role = 'student' and tm.is_student_lead)))
        or (c.channel_type in ('team', 'standard') and tm.role in ('team_admin', 'mentor'))
        or (c.channel_type in ('team', 'standard') and tm.role = 'student' and exists (
              select 1 from public.channel_members cm
               where cm.channel_id = p_channel_id and cm.user_id = auth.uid()
                 and cm.permission <> 'read_only'))
      ));
$$;

CREATE FUNCTION public.is_idea_editor(p_team_number integer) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.team_members m
     where m.team_number = p_team_number and m.user_id = auth.uid()
       and (m.role in ('team_admin', 'mentor')
            or (m.role = 'student'
                and (m.perm_manage_projects_scouting
                     or exists (select 1 from public.idea_members i
                                 where i.team_number = m.team_number and i.user_id = m.user_id)))));
$$;

CREATE FUNCTION public.is_safety_contact(p_team integer) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.team_members m
     where m.team_number = p_team and m.user_id = auth.uid()
       and (m.role = 'team_admin'
            or (m.role = 'mentor'
                and (m.is_backup_admin
                     or exists (select 1 from public.safety_contacts c
                                 where c.team_number = p_team and c.user_id = m.user_id))))
  )
$$;

CREATE FUNCTION public.is_team_admin(p_team integer) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.team_members
    where team_number = p_team and user_id = auth.uid()
      and role = 'team_admin');
$$;

CREATE FUNCTION public.is_team_adult(p_team integer) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.team_members
    where team_number = p_team and user_id = auth.uid()
      and role in ('team_admin', 'mentor'));
$$;

CREATE FUNCTION public.is_team_auditor(p_team integer) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.team_auditors
                  where team_number = p_team and user_id = (select auth.uid()))
$$;

CREATE FUNCTION public.is_team_member(p_team integer) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.team_members
    where team_number = p_team and user_id = auth.uid()
      and role in ('team_admin', 'mentor', 'student'));
$$;

CREATE FUNCTION public.join_code_canon(p_code text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select translate(upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')), 'OILSB', '01158')
$$;

CREATE FUNCTION public.keep_archived_file() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if (exists (select 1 from public.message_archive a where a.attachment_id = old.id)
      or exists (select 1 from public.messages m where m.attachment_id = old.id and not m.deleted))
     and not public.team_wipe_in_progress(old.team_number) then
    raise exception 'AUTON_ARCHIVED_FILE: this file is kept in the team''s message archive' using errcode = 'P0001';
  end if;
  return old;
end $$;

CREATE FUNCTION public.kiosk_end(p_kiosk uuid, p_actor uuid, p_reason text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v record;
begin
  if p_reason not in ('exit', 'stopped', 'expired') then
    raise exception 'unknown kiosk end reason %', p_reason using errcode = '22023';
  end if;
  update public.kiosk_sessions
     set ended_at = now(), ended_reason = p_reason, ended_by = p_actor
   where id = p_kiosk and ended_at is null
  returning id, team_number, meeting_id, mode into v;
  if not found then
    return false;
  end if;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (p_actor, 'kiosk_stop',
          case when v.meeting_id is null then 'kiosk' else 'meeting' end,
          coalesce(v.meeting_id, v.id)::text,
          jsonb_build_object('team_number', v.team_number, 'kiosk_session_id', v.id, 'reason', p_reason,
                             'mode', v.mode));
  return true;
end $$;

CREATE FUNCTION public.kiosk_exit_failed(p_kiosk uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v integer;
begin
  update public.kiosk_sessions
     set exit_failures = case when exit_failures + 1 >= 5 then 0 else exit_failures + 1 end,
         exit_locked_until = case when exit_failures + 1 >= 5 then now() + interval '15 minutes'
                                  else exit_locked_until end
   where id = p_kiosk
  returning exit_failures into v;
  return jsonb_build_object('locked_until',
    (select exit_locked_until from public.kiosk_sessions where id = p_kiosk and exit_locked_until > now()));
end $$;

CREATE FUNCTION public.kiosk_info(p_token text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  k      record;
  v_loc  text;
  v_pick boolean;
  v_list jsonb;
begin
  select * into k from public.kiosk_lookup(p_token);
  if k.state = 'invalid' then
    return jsonb_build_object('ok', false, 'state', 'invalid');
  end if;
  v_pick := public.kiosk_student_picks(k.team_number, k.location_id);
  if not v_pick then
    select l.name into v_loc from public.team_locations l where l.id = k.location_id;
  end if;
  if v_pick then
    v_list := public.kiosk_location_list(k.team_number);
  end if;
  return jsonb_build_object('ok', true, 'state', k.state, 'team_number', k.team_number,
                            'meeting_title', k.meeting_title, 'opens_at', k.opens_at,
                            'closes_at', k.closes_at, 'require_pin', k.require_pin,
                            'location_name', v_loc, 'mode', k.mode, 'expires_at', k.expires_at,
                            'location_pick', v_pick, 'locations', coalesce(v_list, '[]'::jsonb));
end $$;

CREATE FUNCTION public.kiosk_location_check() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if tg_op = 'UPDATE' and new.location_id is not null and new.location_id is distinct from old.location_id then
    raise exception 'AUTON_LOCATIONS: a kiosk keeps its location' using errcode = 'P0001';
  end if;
  if new.location_id is not null and not exists (
       select 1 from public.team_locations l where l.id = new.location_id and l.team_number = new.team_number) then
    raise exception 'AUTON_LOCATIONS: that location is not on this team' using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.kiosk_location_list(p_team integer) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name) order by l.sort, l.name, l.id), '[]'::jsonb)
    from public.team_locations l where l.team_number = p_team and l.archived_at is null
$$;

CREATE FUNCTION public.kiosk_lookup(p_token text, OUT kiosk_id uuid, OUT team_number integer, OUT meeting_id uuid, OUT state text, OUT opens_at timestamp with time zone, OUT closes_at timestamp with time zone, OUT meeting_title text, OUT require_pin boolean, OUT mode text, OUT expires_at timestamp with time zone, OUT location_id uuid) RETURNS record
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v record;
begin
  state := 'invalid';
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return;
  end if;
  select k.id, k.team_number, k.meeting_id, k.ended_at, k.require_pin as session_pin, k.mode, k.expires_at,
         k.location_id, m.starts_at, m.started_at, m.ends_at, m.closed_at, m.title, t.status, t.kiosk_require_pin
    into v
    from public.kiosk_sessions k
    left join public.meetings m on m.id = k.meeting_id
    join public.teams t on t.team_number = k.team_number
   where k.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  if not found then
    return;
  end if;
  kiosk_id := v.id;
  team_number := v.team_number;
  meeting_id := v.meeting_id;
  mode := v.mode;
  expires_at := v.expires_at;
  location_id := v.location_id;
  if v.mode = 'open' then
    meeting_title := 'Open hours';
    require_pin := true;
    closes_at := v.expires_at;
    state := case
      when v.ended_at is not null                                   then 'ended'
      when v.status <> 'active'::public.team_status                 then 'team_inactive'
      when now() >= v.expires_at                                    then 'expired'
      when not public.open_window_allows(v.team_number, now())      then 'closed'
      else 'active'
    end;
    return;
  end if;
  meeting_title := v.title;
  require_pin := v.kiosk_require_pin or v.session_pin;
  select w.opens_at, w.closes_at into opens_at, closes_at
    from public.kiosk_window(v.starts_at, v.started_at, v.ends_at) w;
  state := case
    when v.ended_at is not null                    then 'ended'
    when v.status <> 'active'::public.team_status  then 'team_inactive'
    when v.closed_at is not null                   then 'meeting_ended'
    when now() >= closes_at                        then 'expired'
    when now() < opens_at                          then 'not_yet'
    else 'active'
  end;
end $_$;

CREATE FUNCTION public.kiosk_mode_check() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.mode = 'meeting' and not exists (
       select 1 from public.meetings m where m.id = new.meeting_id and m.team_number = new.team_number and m.kind = 'meeting') then
    raise exception 'AUTON_KIOSK: a meeting kiosk needs a meeting of its team' using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.kiosk_renew_open(p_kiosk uuid, p_actor uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v   record;
  v_exp timestamptz := now() + interval '30 days';
begin
  if nullif(current_setting('request.jwt.claims', true), '') is not null
     and auth.role() <> 'service_role' then
    raise exception 'kiosk_renew_open is server-only' using errcode = '42501';
  end if;
  select k.id, k.team_number, k.mode, k.ended_at into v from public.kiosk_sessions k where k.id = p_kiosk for update;
  if not found or v.mode <> 'open' or v.ended_at is not null then
    return jsonb_build_object('ok', false, 'error', 'not_open');
  end if;
  if p_actor is null or not exists (
       select 1 from public.team_members tm where tm.team_number = v.team_number and tm.user_id = p_actor
          and tm.role in ('team_admin'::public.team_role, 'mentor'::public.team_role)) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  update public.kiosk_sessions set expires_at = v_exp where id = p_kiosk;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (p_actor, 'kiosk_renew', 'kiosk', p_kiosk::text,
          jsonb_build_object('team_number', v.team_number, 'kiosk_session_id', p_kiosk, 'expires_at', v_exp));
  return jsonb_build_object('ok', true, 'expires_at', v_exp);
end $$;

CREATE FUNCTION public.kiosk_search(p_token text, p_query text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  k       record;
  v_q     text;
  v_rows  jsonb;
  v_count integer;
  v_start timestamptz;
begin
  select * into k from public.kiosk_lookup(p_token);
  if not (k.state = 'active' or (k.mode = 'open' and k.state = 'closed')) then
    return jsonb_build_object('ok', false, 'state', k.state);
  end if;

  update public.kiosk_sessions
     set search_window_start = case when search_window_start is null
                                      or search_window_start <= now() - interval '1 minute'
                                    then now() else search_window_start end,
         search_count = case when search_window_start is null
                               or search_window_start <= now() - interval '1 minute'
                             then 1 else search_count + 1 end
   where id = k.kiosk_id
  returning search_count, search_window_start into v_count, v_start;
  if v_count > 60 then
    return jsonb_build_object('ok', false, 'error', 'slow_down',
      'retry_after', greatest(1, ceil(extract(epoch from (v_start + interval '1 minute' - now()))))::integer);
  end if;

  v_q := lower(btrim(regexp_replace(coalesce(p_query, ''), '\s+', ' ', 'g')));
  if length(v_q) < 2 or length(v_q) > 60 then
    return jsonb_build_object('ok', true, 'results', '[]'::jsonb);
  end if;
  v_q := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');

  with s as (
    select tm.user_id, tm.joined_at, nullif(btrim(p.username), '') as username, nm.fn, nm.ln
      from public.team_members tm
      join public.profiles p on p.id = tm.user_id
      cross join lateral (
        select coalesce(nullif(btrim(p.first_name), ''), split_part(btrim(p.display_name), ' ', 1)) as fn,
               coalesce(nullif(btrim(p.last_name), ''),
                        nullif(btrim(substr(btrim(p.display_name),
                                            length(split_part(btrim(p.display_name), ' ', 1)) + 1)), ''),
                        '') as ln
      ) nm
     where tm.team_number = k.team_number
       and tm.role = 'student'::public.team_role
  ),
  need as (
    select s.*,
           (select min(g) from generate_series(1, greatest(length(s.ln), 1)) g
             where not exists (select 1 from s o
                                where o.user_id <> s.user_id
                                  and lower(o.fn) = lower(s.fn)
                                  and lower(left(o.ln, g)) = lower(left(s.ln, g)))) as letters,
           count(*) over (partition by lower(s.fn), lower(s.ln)) as same_name,
           row_number() over (partition by lower(s.fn), lower(s.ln) order by s.joined_at, s.user_id) as nth
      from s
  ),
  labelled as (
    select n.user_id, n.fn, n.ln,
           case
             when n.same_name > 1 then
               btrim(n.fn || ' ' || n.ln) || coalesce(' @' || n.username, ' #' || n.nth)
             when n.ln = '' then n.fn
             when n.letters is null or n.letters >= length(n.ln) then n.fn || ' ' || n.ln
             else n.fn || ' ' || upper(left(n.ln, 1)) || substr(n.ln, 2, n.letters - 1) || '.'
           end as label
      from need n
  )
  select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'label', m.label,
                                               'signed_in', m.signed_in) order by m.label, m.user_id),
                  '[]'::jsonb)
    into v_rows
    from (
      select l.user_id, l.label,
             case when k.mode = 'open' then
               exists (select 1 from public.signins si join public.meetings mm on mm.id = si.meeting_id
                        where mm.team_number = k.team_number and mm.kind = 'open'
                          and si.user_id = l.user_id and si.clock_out_at is null)
             else
               exists (select 1 from public.signins si
                        where si.meeting_id = k.meeting_id and si.user_id = l.user_id
                          and si.clock_out_at is null)
             end as signed_in
        from labelled l
       where (lower(l.fn) like v_q || '%' or lower(l.ln) like v_q || '%'
              or lower(l.fn || ' ' || l.ln) like v_q || '%')
         and (k.state = 'active'
              or exists (select 1 from public.signins si join public.meetings mm on mm.id = si.meeting_id
                          where mm.team_number = k.team_number and mm.kind = 'open'
                            and si.user_id = l.user_id and si.clock_out_at is null))
       order by l.label, l.user_id
       limit 8
    ) m;
  return jsonb_build_object('ok', true, 'results', v_rows);
end $$;

CREATE FUNCTION public.kiosk_sign(p_token text, p_user uuid, p_action text, p_pin text DEFAULT NULL::text, p_location uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  k        record;
  v_pin    record;
  v_open   record;
  v_loc    uuid;
  v_fails  integer;
  v_first  text;
  v_count  integer;
  v_start  timestamptz;
  v_meet   uuid;
  v_closed integer := 0;
  v_pick   boolean;
  v_choice text;
begin
  select * into k from public.kiosk_lookup(p_token);
  if not (k.state = 'active' or (k.mode = 'open' and k.state = 'closed' and p_action = 'out')) then
    return jsonb_build_object('ok', false, 'state', k.state);
  end if;
  if p_action is null or p_action not in ('in', 'out') or p_user is null then
    return jsonb_build_object('ok', false, 'error', 'bad_request');
  end if;

  update public.kiosk_sessions
     set sign_window_start = case when sign_window_start is null
                                    or sign_window_start <= now() - interval '1 minute'
                                  then now() else sign_window_start end,
         sign_count = case when sign_window_start is null
                             or sign_window_start <= now() - interval '1 minute'
                           then 1 else sign_count + 1 end
   where id = k.kiosk_id
  returning sign_count, sign_window_start into v_count, v_start;
  if v_count > 120 then
    return jsonb_build_object('ok', false, 'error', 'slow_down',
      'retry_after', greatest(1, ceil(extract(epoch from (v_start + interval '1 minute' - now()))))::integer);
  end if;

  if not exists (select 1 from public.team_members tm
                  where tm.team_number = k.team_number and tm.user_id = p_user
                    and tm.role = 'student'::public.team_role) then
    return jsonb_build_object('ok', false, 'error', 'not_member');
  end if;

  if k.require_pin then
    select a.pin_hash, a.failed_attempts, a.locked_until into v_pin
      from public.attendance_pins a where a.user_id = p_user
       for update;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'pin_not_set');
    end if;
    if v_pin.locked_until is not null and v_pin.locked_until > now() then
      return jsonb_build_object('ok', false, 'error', 'pin_locked', 'locked_until', v_pin.locked_until);
    end if;
    if p_pin is null or p_pin !~ '^[0-9]{4}$'
       or extensions.crypt(p_pin, v_pin.pin_hash) <> v_pin.pin_hash then
      v_fails := case when v_pin.locked_until is not null then 1 else v_pin.failed_attempts + 1 end;
      update public.attendance_pins
         set failed_attempts = case when v_fails >= 5 then 0 else v_fails end,
             locked_until = case when v_fails >= 5 then now() + interval '15 minutes' end
       where user_id = p_user;
      if v_fails >= 5 then
        return jsonb_build_object('ok', false, 'error', 'pin_locked', 'locked_until', now() + interval '15 minutes');
      end if;
      return jsonb_build_object('ok', false, 'error', 'pin_wrong', 'attempts_left', 5 - v_fails);
    end if;
    if v_pin.failed_attempts <> 0 or v_pin.locked_until is not null then
      update public.attendance_pins set failed_attempts = 0, locked_until = null where user_id = p_user;
    end if;
  end if;

  select coalesce(nullif(btrim(p.first_name), ''), split_part(btrim(p.display_name), ' ', 1))
    into v_first from public.profiles p where p.id = p_user;

  if k.mode = 'open' then
    v_closed := public.close_due_open_signins(k.team_number, p_user);
    select si.id, si.clock_in_at into v_open
      from public.signins si join public.meetings m on m.id = si.meeting_id
     where m.team_number = k.team_number and m.kind = 'open'
       and si.user_id = p_user and si.clock_out_at is null
       for update of si;
    if p_action = 'in' then
      if found then
        return jsonb_build_object('ok', false, 'error', 'already_in', 'signed_in', true);
      end if;
      if exists (select 1 from public.signins si join public.meetings m on m.id = si.meeting_id
                  where m.team_number = k.team_number and si.user_id = p_user and si.clock_out_at is null) then
        return jsonb_build_object('ok', false, 'error', 'in_meeting');
      end if;
      v_loc := k.location_id;
      v_pick := public.kiosk_student_picks(k.team_number, k.location_id);
      if v_pick then
        v_choice := public.location_choice(k.team_number, p_location);
        if v_choice <> 'ok' then
          return jsonb_build_object('ok', false, 'error', v_choice,
                                    'locations', public.kiosk_location_list(k.team_number));
        end if;
        v_loc := p_location;
      end if;
      v_meet := public.open_hours_meeting(k.team_number, (select s.started_by from public.kiosk_sessions s where s.id = k.kiosk_id));
      begin
        insert into public.signins (meeting_id, user_id, location_id, source, kiosk_session_id)
        values (v_meet, p_user, v_loc, 'kiosk', k.kiosk_id);
      exception when unique_violation then
        return jsonb_build_object('ok', false, 'error', 'already_in', 'signed_in', true);
      end;
      return jsonb_build_object('ok', true, 'action', 'signed_in', 'first_name', v_first);
    end if;
    if not found then
      return jsonb_build_object('ok', false,
                                'error', case when v_closed > 0 then 'auto_closed' else 'not_in' end,
                                'signed_in', false);
    end if;
    update public.signins
       set clock_out_at = now(), clock_out_source = 'kiosk', clock_out_kiosk_session_id = k.kiosk_id
     where id = v_open.id;
    return jsonb_build_object('ok', true, 'action', 'signed_out', 'first_name', v_first,
                              'minutes', floor(extract(epoch from (now() - v_open.clock_in_at)) / 60));
  end if;

  select si.id, si.clock_in_at into v_open
    from public.signins si
   where si.meeting_id = k.meeting_id and si.user_id = p_user and si.clock_out_at is null
     for update;

  if p_action = 'in' then
    if found then
      return jsonb_build_object('ok', false, 'error', 'already_in', 'signed_in', true);
    end if;
    if exists (select 1 from public.signins si join public.meetings m on m.id = si.meeting_id
                where m.team_number = k.team_number and m.kind = 'open'
                  and si.user_id = p_user and si.clock_out_at is null) then
      return jsonb_build_object('ok', false, 'error', 'in_open_hours');
    end if;
    v_loc := k.location_id;
    v_pick := public.kiosk_student_picks(k.team_number, k.location_id);
    if v_pick then
      v_choice := public.location_choice(k.team_number, p_location);
      if v_choice <> 'ok' then
        return jsonb_build_object('ok', false, 'error', v_choice,
                                  'locations', public.kiosk_location_list(k.team_number));
      end if;
      v_loc := p_location;
    end if;
    begin
      insert into public.signins (meeting_id, user_id, location_id, source, kiosk_session_id)
      values (k.meeting_id, p_user, v_loc, 'kiosk', k.kiosk_id);
    exception when unique_violation then
      return jsonb_build_object('ok', false, 'error', 'already_in', 'signed_in', true);
    end;
    return jsonb_build_object('ok', true, 'action', 'signed_in', 'first_name', v_first);
  end if;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_in', 'signed_in', false);
  end if;
  update public.signins
     set clock_out_at = now(), clock_out_source = 'kiosk', clock_out_kiosk_session_id = k.kiosk_id
   where id = v_open.id;
  return jsonb_build_object('ok', true, 'action', 'signed_out', 'first_name', v_first,
                            'minutes', floor(extract(epoch from (now() - v_open.clock_in_at)) / 60));
end $_$;

CREATE FUNCTION public.kiosk_start(p_meeting uuid, p_location uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid    uuid := auth.uid();
  v        record;
  v_open   timestamptz;
  v_close  timestamptz;
  v_token  text;
  v_id     uuid;
  v_pin    boolean;
  v_choice text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  select m.id, m.team_number, m.starts_at, m.started_at, m.ends_at, m.closed_at, t.status
    into v
    from public.meetings m join public.teams t on t.team_number = m.team_number
   where m.id = p_meeting;
  if not found or not public.has_team_perm(v.team_number, 'manage_schedule') then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if v.status <> 'active'::public.team_status then
    return jsonb_build_object('ok', false, 'error', 'team_read_only');
  end if;
  if v.closed_at is not null then
    return jsonb_build_object('ok', false, 'error', 'meeting_ended');
  end if;
  select w.opens_at, w.closes_at into v_open, v_close
    from public.kiosk_window(v.starts_at, v.started_at, v.ends_at) w;
  if now() >= v_close then
    return jsonb_build_object('ok', false, 'error', 'too_late');
  end if;
  if (select count(*) from public.kiosk_sessions k where k.meeting_id = p_meeting and k.ended_at is null) >= 5 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  v_choice := public.kiosk_start_location(v.team_number, p_location);
  if v_choice <> 'ok' then
    return jsonb_build_object('ok', false, 'error', v_choice);
  end if;
  v_pin := not public.is_team_adult(v.team_number);
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.kiosk_sessions (team_number, meeting_id, started_by, token_hash, require_pin, location_id)
  values (v.team_number, p_meeting, v_uid, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_pin, p_location)
  returning id into v_id;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (v_uid, 'kiosk_start', 'meeting', p_meeting::text,
          jsonb_build_object('team_number', v.team_number, 'kiosk_session_id', v_id, 'require_pin', v_pin,
                             'location_id', p_location));
  return jsonb_build_object('ok', true, 'token', v_token, 'kiosk_id', v_id,
                            'opens_at', v_open, 'closes_at', v_close, 'require_pin', v_pin);
end $$;

CREATE FUNCTION public.kiosk_start_location(p_team integer, p_location uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case
    when coalesce((select s.location_pick from public.team_kiosk_settings s where s.team_number = p_team), false)
      then case when p_location is null then 'ok' else public.location_choice(p_team, p_location) end
    else public.location_choice(p_team, p_location)
  end
$$;

CREATE FUNCTION public.kiosk_start_open(p_team integer, p_location uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid    uuid := auth.uid();
  v_status public.team_status;
  v_token  text;
  v_id     uuid;
  v_choice text;
  v_exp    timestamptz := now() + interval '30 days';
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  if not public.is_team_adult(p_team) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  select t.status into v_status from public.teams t where t.team_number = p_team;
  if v_status is distinct from 'active'::public.team_status then
    return jsonb_build_object('ok', false, 'error', 'team_read_only');
  end if;
  if not public.team_module_on_raw(p_team, 'hours') then
    return jsonb_build_object('ok', false, 'error', 'hours_off');
  end if;
  if (select count(*) from public.kiosk_sessions k
       where k.team_number = p_team and k.mode = 'open' and k.ended_at is null and k.expires_at > now()) >= 5 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  v_choice := public.kiosk_start_location(p_team, p_location);
  if v_choice <> 'ok' then
    return jsonb_build_object('ok', false, 'error', v_choice);
  end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.kiosk_sessions (team_number, meeting_id, started_by, token_hash, require_pin, location_id, mode, expires_at)
  values (p_team, null, v_uid, encode(extensions.digest(v_token, 'sha256'), 'hex'), true, p_location, 'open', v_exp)
  returning id into v_id;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (v_uid, 'kiosk_start', 'kiosk', v_id::text,
          jsonb_build_object('team_number', p_team, 'kiosk_session_id', v_id, 'mode', 'open',
                             'location_id', p_location, 'expires_at', v_exp));
  return jsonb_build_object('ok', true, 'token', v_token, 'kiosk_id', v_id, 'expires_at', v_exp, 'require_pin', true);
end $$;

CREATE FUNCTION public.kiosk_stop(p_kiosk uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_team integer;
  v_mode text;
begin
  select k.team_number, k.mode into v_team, v_mode from public.kiosk_sessions k where k.id = p_kiosk;
  if v_team is null or auth.uid() is null
     or not (public.is_team_adult(v_team)
             or (v_mode = 'meeting' and public.has_team_perm(v_team, 'manage_schedule'))) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  return jsonb_build_object('ok', true, 'stopped', public.kiosk_end(p_kiosk, auth.uid(), 'stopped'));
end $$;

CREATE FUNCTION public.kiosk_student_picks(p_team integer, p_kiosk_location uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.team_locations l where l.team_number = p_team and l.archived_at is null)
     and (coalesce((select s.location_pick from public.team_kiosk_settings s where s.team_number = p_team), false)
          or p_kiosk_location is null)
$$;

CREATE FUNCTION public.kiosk_window(p_starts timestamp with time zone, p_started timestamp with time zone, p_ends timestamp with time zone, OUT opens_at timestamp with time zone, OUT closes_at timestamp with time zone) RETURNS record
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select least(p_starts, coalesce(p_started, p_starts)) - interval '30 minutes',
         coalesce(p_ends + interval '2 hours', p_starts + interval '12 hours')
$$;

CREATE FUNCTION public.location_choice(p_team integer, p_location uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case
    when p_location is null then
      case when exists (select 1 from public.team_locations l
                         where l.team_number = p_team and l.archived_at is null)
           then 'location_required' else 'ok' end
    when exists (select 1 from public.team_locations l
                  where l.id = p_location and l.team_number = p_team and l.archived_at is null)
      then 'ok'
    else 'bad_location'
  end
$$;

CREATE FUNCTION public.lock_decided_hour_adjustment() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  if nullif(current_setting('request.jwt.claims', true), '') is null
    then return NEW; end if;
  if (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
    = 'service_role' then return NEW; end if;
  if OLD.status != 'pending' then
    raise exception 'hour_adjustment % has already been decided', OLD.id;
  end if;
  return NEW;
end;
$$;

CREATE FUNCTION public.log_hour_adjustment() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_subject_type text := case when new.user_id is null then 'hour_adjustment' else 'user' end;
  v_subject_id   uuid := coalesce(new.user_id, new.id);
begin
  if tg_op = 'INSERT' then
    insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
    values (new.created_by, 'hours_adjust', v_subject_type, v_subject_id,
            jsonb_build_object('team_number',   new.team_number,
                               'minutes',       new.minutes,
                               'kind',          new.kind,
                               'season',        new.season,
                               'adjustment_id', new.id));
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status != 'pending' then
    insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
    values (new.decided_by, 'hours_submission_decided', v_subject_type, v_subject_id,
            jsonb_build_object('team_number',   new.team_number,
                               'minutes',       new.minutes,
                               'decision',      new.status,
                               'season',        new.season,
                               'adjustment_id', new.id));
  end if;
  return new;
end $$;

CREATE FUNCTION public.maintain_build_log_comment_count() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if (TG_OP = 'INSERT' and new.mod_status = 'approved' and not new.deleted) then
    update build_log_entries set comment_count = comment_count + 1 where id = new.entry_id;
  elsif (TG_OP = 'DELETE' and old.mod_status = 'approved' and not old.deleted) then
    update build_log_entries set comment_count = comment_count - 1 where id = old.entry_id;
  elsif (TG_OP = 'UPDATE') then
    if (old.mod_status = 'approved' and not old.deleted)
       and (new.mod_status <> 'approved' or new.deleted) then
      update build_log_entries set comment_count = comment_count - 1 where id = new.entry_id;
    end if;
    if (new.mod_status = 'approved' and not new.deleted)
       and (old.mod_status <> 'approved' or old.deleted) then
      update build_log_entries set comment_count = comment_count + 1 where id = new.entry_id;
    end if;
  end if;
  return null;
end $$;

CREATE FUNCTION public.maintain_build_log_comment_reply_count() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  if tg_op = 'INSERT' and new.parent_id is not null then
    update build_log_comments set reply_count = reply_count + 1 where id = new.parent_id;
  elsif tg_op = 'DELETE' and old.parent_id is not null then
    update build_log_comments set reply_count = reply_count - 1 where id = old.parent_id;
  end if;
  return null;
end;
$$;

CREATE FUNCTION public.maintain_build_log_comment_vote_count() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if tg_op = 'INSERT' then
    if new.value =  1 then update build_log_comments set upvote_count   = upvote_count   + 1 where id = new.comment_id; end if;
    if new.value = -1 then update build_log_comments set downvote_count = downvote_count + 1 where id = new.comment_id; end if;
  elsif tg_op = 'DELETE' then
    if old.value =  1 then update build_log_comments set upvote_count   = upvote_count   - 1 where id = old.comment_id; end if;
    if old.value = -1 then update build_log_comments set downvote_count = downvote_count - 1 where id = old.comment_id; end if;
  elsif tg_op = 'UPDATE' then
    if old.value =  1 then update build_log_comments set upvote_count   = upvote_count   - 1 where id = old.comment_id; end if;
    if old.value = -1 then update build_log_comments set downvote_count = downvote_count - 1 where id = old.comment_id; end if;
    if new.value =  1 then update build_log_comments set upvote_count   = upvote_count   + 1 where id = new.comment_id; end if;
    if new.value = -1 then update build_log_comments set downvote_count = downvote_count + 1 where id = new.comment_id; end if;
  end if;
  return null;
end;
$$;

CREATE FUNCTION public.maintain_build_log_like_count() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if (TG_OP = 'INSERT') then
    update build_log_entries set like_count = like_count + 1 where id = new.entry_id;
  elsif (TG_OP = 'DELETE') then
    update build_log_entries set like_count = like_count - 1 where id = old.entry_id;
  end if;
  return null;
end $$;

CREATE FUNCTION public.maintain_comment_count() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if (TG_OP = 'INSERT') then
    update board_posts set comment_count = comment_count + 1 where id = new.post_id;
  elsif (TG_OP = 'DELETE') then
    update board_posts set comment_count = comment_count - 1 where id = old.post_id;
  end if;
  return null;
end $$;

CREATE FUNCTION public.maintain_idea_comment_count() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NOT NEW.deleted THEN
    UPDATE idea_cards SET comment_count = comment_count + 1 WHERE id = NEW.card_id;
  ELSIF TG_OP = 'DELETE' AND NOT OLD.deleted THEN
    UPDATE idea_cards SET comment_count = comment_count - 1 WHERE id = OLD.card_id;
  ELSIF TG_OP = 'UPDATE' AND NOT OLD.deleted AND NEW.deleted THEN
    UPDATE idea_cards SET comment_count = comment_count - 1 WHERE id = NEW.card_id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.maintain_idea_link_count() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF    TG_OP = 'INSERT' THEN UPDATE idea_cards SET link_count = link_count + 1 WHERE id = NEW.card_id;
  ELSIF TG_OP = 'DELETE' THEN UPDATE idea_cards SET link_count = link_count - 1 WHERE id = OLD.card_id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.match_form_problem(p jsonb) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $_$
declare
  s        jsonb;
  f        jsonb;
  o        jsonb;
  k        text;
  t        text;
  seen_sec text[] := '{}';
  seen_fld text[] := '{}';
  seen_opt text[];
  n_fields int := 0;
  common   text[] := array['id', 'label', 'type', 'help', 'required', 'show_in'];
  allowed  text[];
begin
  if p is null or jsonb_typeof(p) <> 'object' then return 'not an object'; end if;
  for k in select jsonb_object_keys(p) loop
    if k <> 'sections' then return 'unknown key ' || left(k, 20); end if;
  end loop;
  if jsonb_typeof(p -> 'sections') is distinct from 'array' then return 'sections must be a list'; end if;
  if jsonb_array_length(p -> 'sections') not between 1 and 4 then return 'one to four sections'; end if;
  if octet_length(p::text) > 65536 then return 'form too large'; end if;

  for s in select * from jsonb_array_elements(p -> 'sections') loop
    if jsonb_typeof(s) <> 'object' then return 'section must be an object'; end if;
    for k in select jsonb_object_keys(s) loop
      if k not in ('id', 'fields') then return 'unknown section key ' || left(k, 20); end if;
    end loop;
    if (s ->> 'id') is null or (s ->> 'id') not in ('auto', 'teleop', 'endgame', 'after') then return 'unknown section'; end if;
    if (s ->> 'id') = any (seen_sec) then return 'section listed twice'; end if;
    seen_sec := seen_sec || (s ->> 'id');
    if jsonb_typeof(s -> 'fields') is distinct from 'array' then return 'fields must be a list'; end if;

    for f in select * from jsonb_array_elements(s -> 'fields') loop
      n_fields := n_fields + 1;
      if n_fields > 60 then return 'at most 60 fields'; end if;
      if jsonb_typeof(f) <> 'object' then return 'field must be an object'; end if;
      if jsonb_typeof(f -> 'id') is distinct from 'string' or (f ->> 'id') !~ '^[a-z][a-z0-9_]{0,39}$' then return 'bad field id'; end if;
      if (f ->> 'id') = any (seen_fld) then return 'field id used twice'; end if;
      seen_fld := seen_fld || (f ->> 'id');
      if jsonb_typeof(f -> 'label') is distinct from 'string' or char_length(btrim(f ->> 'label')) not between 1 and 60 then return 'label must be 1 to 60 characters'; end if;
      t := f ->> 'type';
      allowed := case t
        when 'counter'   then array['min', 'max', 'points']
        when 'toggle'    then array['points']
        when 'choice'    then array['options', 'multi']
        when 'rating'    then array['max']
        when 'text'      then array['multiline']
        when 'auto_path' then array['max_points', 'image']
        else null end;
      if allowed is null or t is null then return 'unknown field type'; end if;
      allowed := common || allowed;
      for k in select jsonb_object_keys(f) loop
        if not (k = any (allowed)) then return 'unknown field key ' || left(k, 20); end if;
      end loop;
      if f ? 'help' and (jsonb_typeof(f -> 'help') <> 'string' or char_length(f ->> 'help') > 200) then return 'help must be at most 200 characters'; end if;
      if f ? 'required' and jsonb_typeof(f -> 'required') <> 'boolean' then return 'required must be yes or no'; end if;
      if f ? 'show_in' then
        if jsonb_typeof(f -> 'show_in') <> 'object' then return 'show_in must be an object'; end if;
        for k in select jsonb_object_keys(f -> 'show_in') loop
          if k not in ('data', 'pick_board', 'ai') or jsonb_typeof(f -> 'show_in' -> k) <> 'boolean' then return 'bad show_in'; end if;
        end loop;
      end if;
      if f ? 'points' and (jsonb_typeof(f -> 'points') <> 'number' or (f ->> 'points')::numeric not between -100 and 100) then return 'points must be -100 to 100'; end if;

      if t = 'counter' then
        if f ? 'min' and (jsonb_typeof(f -> 'min') <> 'number' or (f ->> 'min')::numeric not between 0 and 999 or (f ->> 'min')::numeric <> trunc((f ->> 'min')::numeric)) then return 'counter min must be a whole number 0 to 999'; end if;
        if f ? 'max' and (jsonb_typeof(f -> 'max') <> 'number' or (f ->> 'max')::numeric not between 1 and 999 or (f ->> 'max')::numeric <> trunc((f ->> 'max')::numeric)) then return 'counter max must be a whole number 1 to 999'; end if;
        if coalesce((f ->> 'min')::numeric, 0) >= coalesce((f ->> 'max')::numeric, 999) then return 'counter min must be below max'; end if;
      elsif t = 'choice' then
        if jsonb_typeof(f -> 'options') is distinct from 'array' or jsonb_array_length(f -> 'options') not between 2 and 12 then return 'a choice needs 2 to 12 options'; end if;
        if f ? 'multi' and jsonb_typeof(f -> 'multi') <> 'boolean' then return 'multi must be yes or no'; end if;
        seen_opt := '{}';
        for o in select * from jsonb_array_elements(f -> 'options') loop
          if jsonb_typeof(o) <> 'object' then return 'option must be an object'; end if;
          for k in select jsonb_object_keys(o) loop
            if k not in ('id', 'label', 'points') then return 'unknown option key ' || left(k, 20); end if;
          end loop;
          if jsonb_typeof(o -> 'id') is distinct from 'string' or (o ->> 'id') !~ '^[a-z][a-z0-9_]{0,39}$' then return 'bad option id'; end if;
          if (o ->> 'id') = any (seen_opt) then return 'option id used twice'; end if;
          seen_opt := seen_opt || (o ->> 'id');
          if jsonb_typeof(o -> 'label') is distinct from 'string' or char_length(btrim(o ->> 'label')) not between 1 and 60 then return 'option label must be 1 to 60 characters'; end if;
          if o ? 'points' and (jsonb_typeof(o -> 'points') <> 'number' or (o ->> 'points')::numeric not between -100 and 100) then return 'points must be -100 to 100'; end if;
        end loop;
      elsif t = 'rating' then
        if jsonb_typeof(f -> 'max') is distinct from 'number' or (f ->> 'max')::numeric not in (3, 4, 5, 6, 7, 8, 9, 10) then return 'rating max must be 3 to 10'; end if;
      elsif t = 'text' then
        if f ? 'multiline' and jsonb_typeof(f -> 'multiline') <> 'boolean' then return 'multiline must be yes or no'; end if;
      elsif t = 'auto_path' then
        if f ? 'max_points' and (jsonb_typeof(f -> 'max_points') <> 'number' or (f ->> 'max_points')::numeric not in (8, 16, 32, 64)) then return 'max_points must be 8, 16, 32 or 64'; end if;
        if f ? 'image' and (jsonb_typeof(f -> 'image') <> 'string' or (f ->> 'image') !~ '^[a-z0-9_-]{1,40}$') then return 'bad image'; end if;
      end if;
    end loop;
  end loop;
  return null;
end $_$;

CREATE FUNCTION public.match_form_text(p jsonb) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select left(coalesce(string_agg(x, E'\n'), ''), 20000) from (
    select f ->> 'label' as x from jsonb_array_elements(coalesce(p -> 'sections', '[]')) s, jsonb_array_elements(coalesce(s -> 'fields', '[]')) f
    union all
    select f ->> 'help' from jsonb_array_elements(coalesce(p -> 'sections', '[]')) s, jsonb_array_elements(coalesce(s -> 'fields', '[]')) f where f ? 'help'
    union all
    select o ->> 'label' from jsonb_array_elements(coalesce(p -> 'sections', '[]')) s, jsonb_array_elements(coalesce(s -> 'fields', '[]')) f,
                              jsonb_array_elements(case when jsonb_typeof(f -> 'options') = 'array' then f -> 'options' else '[]' end) o
  ) t where x is not null and x <> ''
$$;

CREATE FUNCTION public.match_form_versions_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if public.team_wipe_in_progress(old.team_number) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'published' then
      raise exception 'AUTON_FORM: a published form version cannot be deleted' using errcode = 'P0001';
    end if;
    return old;
  end if;
  if new.team_number is distinct from old.team_number or new.season is distinct from old.season then
    raise exception 'AUTON_FORM: a form version cannot move to another team or season' using errcode = 'P0001';
  end if;
  if old.status = 'published' and (
       new.status is distinct from old.status or new.version is distinct from old.version
    or new.fields is distinct from old.fields or new.form_text is distinct from old.form_text
    or new.published_at is distinct from old.published_at or new.created_at is distinct from old.created_at
    or new.based_on_version is distinct from old.based_on_version
    or new.based_on_template is distinct from old.based_on_template) then
    raise exception 'AUTON_FORM: a published form version cannot change' using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE TABLE public.meetings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    title text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    recurrence_rule text,
    season integer NOT NULL,
    closed_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    rsvp_enabled boolean DEFAULT true NOT NULL,
    rsvp_closes_at timestamp with time zone,
    auto_close_at_end boolean DEFAULT false NOT NULL,
    started_at timestamp with time zone,
    kind text DEFAULT 'meeting'::text NOT NULL,
    CONSTRAINT meetings_auto_close_requires_end_time CHECK (((NOT auto_close_at_end) OR (ends_at IS NOT NULL))),
    CONSTRAINT meetings_kind_check CHECK ((kind = ANY (ARRAY['meeting'::text, 'open'::text]))),
    CONSTRAINT meetings_title_len CHECK ((length(title) <= 300))
);

CREATE FUNCTION public.meeting_close_time(m public.meetings) RETURNS timestamp with time zone
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select coalesce(m.ends_at, greatest(m.starts_at, coalesce(m.started_at, m.starts_at)) + interval '6 hours')
$$;

CREATE FUNCTION public.meeting_sign_out_all(p_meeting uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_team   integer;
  v_status public.team_status;
  v_kind   text;
  n        integer;
begin
  select m.team_number, t.status, m.kind into v_team, v_status, v_kind
    from public.meetings m join public.teams t on t.team_number = m.team_number
   where m.id = p_meeting;
  if v_team is null or auth.uid() is null
     or not (public.has_team_perm(v_team, 'manage_schedule') or public.is_team_adult(v_team)) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if v_kind = 'open' then
    return jsonb_build_object('ok', false, 'error', 'open_hours');
  end if;
  if v_status <> 'active'::public.team_status then
    return jsonb_build_object('ok', false, 'error', 'team_read_only');
  end if;
  update public.signins
     set clock_out_at = now(), auto_closed = true, clock_out_source = 'sign_out_all'
   where meeting_id = p_meeting and clock_out_at is null;
  get diagnostics n = row_count;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (auth.uid(), 'meeting_sign_out_all', 'meeting', p_meeting::text,
          jsonb_build_object('team_number', v_team, 'rows_swept', n));
  return jsonb_build_object('ok', true, 'signed_out', n);
end $$;

CREATE FUNCTION public.member_display_names(p_ids uuid[]) RETURNS TABLE(id uuid, display_name text, avatar_url text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select p.id, p.display_name, p.avatar_url
    from public.profiles p
   where p.id = any (p_ids[1:500])
     and (p.id = auth.uid()
          or exists (select 1 from public.team_members a
                       join public.team_members b on b.team_number = a.team_number
                      where a.user_id = auth.uid() and b.user_id = p.id
                        and a.role <> 'pending_mentor'::public.team_role
                        and (b.role <> 'pending_mentor'::public.team_role
                             or a.role = 'team_admin'::public.team_role))
          or exists (select 1 from public.team_members a
                       join public.membership_history h on h.team_number = a.team_number
                      where a.user_id = auth.uid() and h.user_id = p.id and h.team_visible
                        and a.role <> 'pending_mentor'::public.team_role)
          or exists (select 1 from public.team_auditors x
                       join public.team_members b on b.team_number = x.team_number
                      where x.user_id = auth.uid() and b.user_id = p.id
                        and b.role <> 'pending_mentor'::public.team_role)
          or exists (select 1 from public.team_auditors x
                       join public.membership_history h on h.team_number = x.team_number
                      where x.user_id = auth.uid() and h.user_id = p.id and h.team_visible)
          or exists (select 1 from public.team_auditors x
                      where x.user_id = p.id and public.is_team_admin(x.team_number)))
$$;

CREATE FUNCTION public.membership_on_confirm() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  s record;
begin
  if old.email_confirmed_at is not null or new.email_confirmed_at is null then
    return null;
  end if;
  select m.team_number, m.role, m.via into s from public.signup_memberships m where m.user_id = new.id;
  if not found then
    return null;
  end if;
  begin
    if exists (select 1 from public.teams t
                where t.team_number = s.team_number and t.status = 'active'::public.team_status)
       and not exists (select 1 from public.team_members tm where tm.user_id = new.id) then
      perform public.apply_signup_membership(new.id, s.team_number, s.role, s.via);
    end if;
  exception when others then
    raise warning 'membership_on_confirm: % (%)', sqlerrm, sqlstate;
  end;
  delete from public.signup_memberships where user_id = new.id;
  return null;
end $$;

CREATE FUNCTION public.message_archive_file(p_team integer, p_archive_ids uuid[]) RETURNS TABLE(archive_id uuid, storage_path text, filename text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select a.id, f.storage_path, f.filename
    from public.message_archive a
    join public.team_files f on f.id = a.attachment_id and f.team_number = a.team_number
   where a.team_number = p_team and a.id = any (p_archive_ids[1:200])
$$;

CREATE FUNCTION public.message_archive_list(p_team integer, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 50, p_before_id uuid DEFAULT NULL::uuid) RETURNS TABLE(id uuid, message_id uuid, kind text, channel_id uuid, channel_name text, author_id uuid, body text, attachment_id uuid, attachment_name text, attachment_mime text, attachment_size bigint, sent_at timestamp with time zone, archived_at timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  n int;
  n_files int;
  v_as text;
begin
  if public.is_team_admin(p_team) then v_as := 'team_admin';
  elsif public.is_team_auditor(p_team) then v_as := 'auditor';
  else raise exception 'AUTON_ARCHIVE: not allowed' using errcode = '42501';
  end if;
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'AUTON_ARCHIVE: pass both p_before and p_before_id, or neither' using errcode = '22023';
  end if;
  return query
    select a.id, a.message_id, a.kind, a.channel_id, a.channel_name, a.author_id, a.body, a.attachment_id,
           f.filename, f.mime_type, f.size_bytes, a.sent_at, a.archived_at
      from public.message_archive a
      left join public.team_files f on f.id = a.attachment_id and f.team_number = a.team_number
     where a.team_number = p_team
       and (p_before is null or a.archived_at < p_before or (a.archived_at = p_before and a.id < p_before_id))
     order by a.archived_at desc, a.id desc
     limit least(greatest(coalesce(p_limit, 50), 1), 200);
  get diagnostics n = row_count;
  select count(*) into n_files from (
    select a.attachment_id
      from public.message_archive a
     where a.team_number = p_team
       and (p_before is null or a.archived_at < p_before or (a.archived_at = p_before and a.id < p_before_id))
     order by a.archived_at desc, a.id desc
     limit least(greatest(coalesce(p_limit, 50), 1), 200)) x
   where x.attachment_id is not null;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values ((select auth.uid()), 'message_archive_view', 'team', p_team::text,
          jsonb_build_object('rows', n, 'as', v_as, 'files', n_files));
end $$;

CREATE FUNCTION public.module_caller_ok(p_team integer) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select nullif(current_setting('request.jwt.claims', true), '') is null
      or coalesce(current_setting('request.jwt.claims', true)::jsonb->>'role', '') = 'service_role'
      or public.is_team_member(p_team)
$$;

CREATE FUNCTION public.module_on_build_comment(p_comment uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case when c.id is null then null else public.module_on_build_entry(c.entry_id) end
    from (select 1) d left join public.build_log_comments c on c.id = p_comment
$$;

CREATE FUNCTION public.module_on_build_entry(p_entry uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case when e.id is null then null else public.team_module_on(e.team_number, 'build_log') end
    from (select 1) d left join public.build_log_entries e on e.id = p_entry
$$;

CREATE FUNCTION public.module_on_channel(p_channel uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case when c.id is null then null
              when public.is_team_auditor(c.team_number) then true
              when not public.module_caller_ok(c.team_number) then null
              else public.team_module_on_raw(c.team_number, public.channel_feature(c.channel_type::text)) end
    from (select 1) d left join public.channels c on c.id = p_channel
$$;

CREATE FUNCTION public.module_on_idea_card(p_card uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case when c.id is null then null else public.team_module_on(c.team_number, 'ideas') end
    from (select 1) d left join public.idea_cards c on c.id = p_card
$$;

CREATE FUNCTION public.module_on_meeting(p_meeting uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case when m.id is null then null else public.team_module_on(m.team_number, 'hours') end
    from (select 1) d left join public.meetings m on m.id = p_meeting
$$;

CREATE FUNCTION public.module_on_message(p_message uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case when m.id is null then null else public.module_on_channel(m.channel_id) end
    from (select 1) d left join public.messages m on m.id = p_message
$$;

CREATE FUNCTION public.module_on_poll(p_poll uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case when p.id is null then null else public.module_on_poll_parts(p.channel_id, p.announcement_id) end
    from (select 1) d left join public.polls p on p.id = p_poll
$$;

CREATE FUNCTION public.module_on_poll_parts(p_channel uuid, p_announcement uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case when t.team is null then null
              when public.is_team_auditor(t.team) then true
              when not public.module_caller_ok(t.team) then null
              else public.team_module_on_raw(t.team, 'chat.polls') and public.team_module_on_raw(t.team, t.feature) end
    from (select coalesce(c.team_number, a.team_number) as team,
                 case when c.id is not null then public.channel_feature(c.channel_type::text) else 'chat.announcements' end as feature
            from (select 1) d
            left join public.channels c on c.id = p_channel
            left join public.announcements a on a.id = p_announcement) t
$$;

CREATE FUNCTION public.module_on_project(p_project uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case when p.id is null then null else public.team_module_on(p.team_number, 'projects') end
    from (select 1) d left join public.projects p on p.id = p_project
$$;

CREATE FUNCTION public.module_on_task(p_task uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case when t.id is null then null else public.module_on_project(t.project_id) end
    from (select 1) d left join public.project_tasks t on t.id = p_task
$$;

CREATE FUNCTION public.module_on_team_file(p_team integer, p_context text, p_context_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case
    when p_team is null then true
    when p_context = 'chat' and public.is_team_auditor(p_team) then true
    when not public.module_caller_ok(p_team) then null
    else public.team_file_on_raw(p_team, p_context, p_context_id) end
$$;

CREATE FUNCTION public.my_auditor_team() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce((select jsonb_build_object('team_number', a.team_number, 'team_name', t.name)
                     from public.team_auditors a join public.teams t on t.team_number = a.team_number
                    where a.user_id = (select auth.uid())), 'null'::jsonb)
$$;

CREATE FUNCTION public.my_student_notices_hidden(p_team integer) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select not public.student_notices_on_raw(p_team, (select auth.uid()))
$$;

CREATE FUNCTION public.new_join_code() RETURNS text
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  c_charset constant text := 'ACDEFGHJKMNPRTWXY34679';
  c_len     constant integer := 9;
  v_code    text := '';
  v_bytes   bytea;
  v_i       integer;
begin
  while length(v_code) < c_len loop
    v_bytes := extensions.gen_random_bytes(16);
    for v_i in 0..15 loop
      if get_byte(v_bytes, v_i) < 242 and length(v_code) < c_len then
        v_code := v_code || substr(c_charset, (get_byte(v_bytes, v_i) % 22) + 1, 1);
      end if;
    end loop;
  end loop;
  return v_code;
end $$;

CREATE FUNCTION public.notify_added_to_sub_team() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_name text;
  v_is_general boolean;
begin
  select st.name, st.is_general into v_name, v_is_general from sub_teams st where st.id = NEW.sub_team_id;

  if v_is_general then
    return NEW;
  end if;

  insert into notifications (user_id, kind, payload, team_number)
  values (
    NEW.user_id,
    'added_to_sub_team',
    jsonb_build_object('sub_team_id', NEW.sub_team_id, 'sub_team_name', v_name),
    NEW.team_number
  );

  return NEW;
end;
$$;

CREATE FUNCTION public.notify_hours_decided() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if NEW.kind = 'member_submission'
     and OLD.status = 'pending'
     and NEW.status in ('approved', 'rejected')
     and NEW.user_id is not null
  then
    insert into public.notifications (user_id, kind, payload, team_number)
    values (
      NEW.user_id,
      'hours_decided',
      jsonb_build_object(
        'adjustment_id', NEW.id,
        'team_number',   NEW.team_number,
        'minutes',       NEW.minutes,
        'reason',        NEW.reason,
        'decision',      NEW.status,
        'season',        NEW.season
      ),
      NEW.team_number
    );
  end if;
  return NEW;
end;
$$;

CREATE FUNCTION public.notify_permissions_changed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  insert into public.notifications (user_id, kind, payload, team_number)
  values (new.user_id, 'permissions_changed',
          jsonb_build_object(
            'team_number', new.team_number,
            'manage_schedule', new.perm_manage_schedule,
            'manage_projects_scouting', new.perm_manage_projects_scouting,
            'manage_roster', new.perm_manage_roster,
            'budget', new.perm_budget,
            'message_parents', new.perm_message_parents,
            'backup_admin', new.is_backup_admin),
          new.team_number);
  return new;
end $$;

CREATE FUNCTION public.notify_project_added() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if NEW.sub_team_id is null then
    return NEW;
  end if;
  insert into notifications (user_id, kind, payload, team_number)
  select
    stm.user_id,
    'project_added',
    jsonb_build_object(
      'project_id', NEW.id,
      'project_title', NEW.title,
      'sub_team_id', NEW.sub_team_id
    ),
    NEW.team_number
  from sub_team_members stm
  where stm.sub_team_id = NEW.sub_team_id
    and stm.user_id is distinct from auth.uid();
  return NEW;
end;
$$;

CREATE FUNCTION public.notify_project_status_changed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if NEW.sub_team_id is null then
    return NEW;
  end if;

  insert into notifications (user_id, kind, payload, team_number)
  select
    stm.user_id,
    'project_status_changed',
    jsonb_build_object(
      'project_id', NEW.id,
      'project_title', NEW.title,
      'old_status', OLD.status,
      'new_status', NEW.status
    ),
    NEW.team_number
  from sub_team_members stm
  where stm.sub_team_id = NEW.sub_team_id;

  return NEW;
end;
$$;

CREATE FUNCTION public.notify_removed_from_sub_team() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_name text;
  v_is_general boolean;
begin
  if not exists (select 1 from profiles where id = OLD.user_id) then
    return OLD;
  end if;

  select st.name, st.is_general into v_name, v_is_general from sub_teams st where st.id = OLD.sub_team_id;

  if v_is_general then
    return OLD;
  end if;

  insert into notifications (user_id, kind, payload, team_number)
  values (
    OLD.user_id,
    'removed_from_sub_team',
    jsonb_build_object('sub_team_id', OLD.sub_team_id, 'sub_team_name', v_name),
    OLD.team_number
  );

  return OLD;
end;
$$;

CREATE FUNCTION public.notify_role_changed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  insert into public.notifications (user_id, kind, payload, team_number)
  values (new.user_id, 'role_changed',
          jsonb_build_object('old_role', old.role, 'new_role', new.role, 'team_number', new.team_number),
          new.team_number);
  return new;
end $$;

CREATE FUNCTION public.notify_scout_assigned() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_existing_id uuid;
  v_existing_payload jsonb;
begin
  select id, payload into v_existing_id, v_existing_payload
  from notifications
  where user_id = NEW.scout_id
    and kind = 'scout_assigned'
    and created_at >= now() - interval '5 minutes'
  order by created_at desc
  limit 1;

  if v_existing_id is not null then
    update notifications
    set payload = jsonb_build_object(
          'count', coalesce((v_existing_payload->>'count')::int, 1) + 1,
          'team_number', NEW.team_number,
          'event_key', NEW.event_key,
          'match_key', NEW.match_key,
          'target_team', NEW.target_team
        ),
        read_at = null,
        team_number = NEW.team_number
    where id = v_existing_id;
  else
    insert into notifications (user_id, kind, payload, team_number)
    values (
      NEW.scout_id,
      'scout_assigned',
      jsonb_build_object(
        'count', 1,
        'team_number', NEW.team_number,
        'event_key', NEW.event_key,
        'match_key', NEW.match_key,
        'target_team', NEW.target_team
      ),
      NEW.team_number
    );
  end if;

  return NEW;
end;
$$;

CREATE FUNCTION public.notify_task_added() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_sub_team_id uuid;
  v_team_number int;
begin
  select p.sub_team_id, p.team_number into v_sub_team_id, v_team_number
  from projects p
  where p.id = NEW.project_id;
  if v_sub_team_id is null then
    return NEW;
  end if;
  insert into notifications (user_id, kind, payload, team_number)
  select
    stm.user_id,
    'task_added',
    jsonb_build_object(
      'task_id', NEW.id,
      'task_title', NEW.title,
      'project_id', NEW.project_id
    ),
    v_team_number
  from sub_team_members stm
  where stm.sub_team_id = v_sub_team_id
    and stm.user_id is distinct from auth.uid();
  return NEW;
end;
$$;

CREATE FUNCTION public.notify_team_on_announcement() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  insert into public.notifications (user_id, kind, payload, team_number)
  select tm.user_id, 'announcement',
         jsonb_build_object('announcement_id', new.id, 'team_number', new.team_number,
                            'body_preview', left(new.body, 200)),
         new.team_number
    from public.team_members tm
   where tm.team_number = new.team_number
     and tm.user_id is distinct from new.author_id
     and tm.role in ('team_admin', 'mentor', 'student');
  return new;
end $$;

CREATE FUNCTION public.notify_team_on_meeting() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.kind = 'open' then
    return new;
  end if;
  insert into public.notifications (user_id, kind, payload, team_number)
  select tm.user_id, 'meeting_scheduled',
         jsonb_build_object('meeting_id', new.id, 'team_number', new.team_number,
                            'title', new.title, 'starts_at', new.starts_at),
         new.team_number
    from public.team_members tm
   where tm.team_number = new.team_number
     and tm.user_id is distinct from new.created_by
     and tm.role in ('team_admin', 'mentor', 'student');
  return new;
end $$;

CREATE FUNCTION public.on_team_member_insert() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_general_id uuid;
begin
  insert into public.channels (team_number, name, auto_join, channel_type)
  select new.team_number, d.name, d.auto_join, d.channel_type
    from (values
      ('team',          true,  'team'::public.channel_type),
      ('mentors',       false, 'mentors'::public.channel_type),
      ('leads',         false, 'leads'::public.channel_type),
      ('announcements', false, 'announcements'::public.channel_type)
    ) as d(name, auto_join, channel_type)
   where not exists (select 1 from public.channels c
                      where c.team_number = new.team_number and c.channel_type = d.channel_type)
  on conflict (team_number, name) do nothing;

  if new.role = 'student' then
    insert into public.channel_members (channel_id, user_id, permission)
    select c.id, new.user_id, 'messaging'::public.channel_permission
      from public.channels c
     where c.team_number = new.team_number and c.auto_join = true
    on conflict do nothing;
  end if;

  insert into public.sub_teams (team_number, name, color, is_general)
  values (new.team_number, 'General', '#FFFFFF', true)
  on conflict (team_number, name) do nothing;

  select id into v_general_id from public.sub_teams where team_number = new.team_number and is_general;

  if v_general_id is not null and new.role <> 'pending_mentor' then
    insert into public.sub_team_members (sub_team_id, user_id, team_number)
    values (v_general_id, new.user_id, new.team_number)
    on conflict (sub_team_id, user_id) do nothing;
  end if;

  return new;
end $$;

CREATE FUNCTION public.on_team_member_role_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.role in ('team_admin', 'mentor') and old.role not in ('team_admin', 'mentor') then
    delete from public.channel_members cm
     where cm.user_id = new.user_id
       and cm.channel_id in (select id from public.channels where team_number = new.team_number);
    delete from public.idea_members
     where team_number = new.team_number and user_id = new.user_id;
  end if;
  return new;
end $$;

CREATE FUNCTION public.open_hours_meeting(p_team integer, p_by uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_id   uuid;
  v_from timestamptz;
  v_to   timestamptz;
  v_last timestamptz;
  v_tz   text;
begin
  perform 1 from public.teams t where t.team_number = p_team for update;
  select m.id into v_id from public.meetings m
   where m.team_number = p_team and m.kind = 'open' and m.closed_at is null
     and m.starts_at <= now() and now() < m.ends_at
   order by m.starts_at desc limit 1;
  if v_id is not null then
    return v_id;
  end if;
  select b.starts_at, b.ends_at into v_from, v_to from public.shop_day_bounds(p_team, now()) b;
  select max(m.ends_at) into v_last from public.meetings m where m.team_number = p_team and m.kind = 'open';
  if v_last is not null and v_last > v_from then
    v_from := v_last;
  end if;
  select tz into v_tz from public.open_kiosk_settings_of(p_team);
  insert into public.meetings (team_number, title, starts_at, started_at, ends_at, season, kind,
                               created_by, rsvp_enabled, auto_close_at_end)
  values (p_team, 'Open hours', v_from, v_from, v_to,
          extract(year from ((v_to - interval '1 second') at time zone v_tz))::integer, 'open',
          p_by, false, false)
  returning id into v_id;
  return v_id;
end $$;

CREATE FUNCTION public.open_kiosk_settings_of(p_team integer, OUT cutoff_local time without time zone, OUT max_minutes integer, OUT forgot_policy text, OUT window_days smallint[], OUT window_from time without time zone, OUT window_until time without time zone, OUT tz text) RETURNS record
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce(s.cutoff_local, '22:00'::time), coalesce(s.max_minutes, 360), coalesce(s.forgot_policy, 'zero'),
         s.window_days, s.window_from, s.window_until, coalesce(t.timezone, 'America/New_York')
    from public.teams t
    left join public.team_open_kiosk_settings s on s.team_number = t.team_number
   where t.team_number = p_team
$$;

CREATE FUNCTION public.open_window_allows(p_team integer, p_at timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case
    when s.window_from is null then true
    when s.window_from < s.window_until then
      extract(dow from (p_at at time zone s.tz))::smallint = any (s.window_days)
      and (p_at at time zone s.tz)::time >= s.window_from
      and (p_at at time zone s.tz)::time <  s.window_until
    else
      (extract(dow from (p_at at time zone s.tz))::smallint = any (s.window_days)
       and (p_at at time zone s.tz)::time >= s.window_from)
      or (extract(dow from ((p_at at time zone s.tz) - interval '1 day'))::smallint = any (s.window_days)
          and (p_at at time zone s.tz)::time < s.window_until)
  end
  from public.open_kiosk_settings_of(p_team) s
$$;

CREATE FUNCTION public.poll_vote_delete_emptied() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  delete from public.poll_votes where id = new.id;
  return null;
end
$$;

CREATE FUNCTION public.poll_vote_skip_empty_insert() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if jsonb_array_length(new.selected_options) = 0 then
    delete from public.poll_votes
     where poll_id = new.poll_id and user_id = new.user_id;
    return null;
  end if;
  return new;
end
$$;

CREATE FUNCTION public.protect_claim_review_fields() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if nullif(current_setting('request.jwt.claims', true), '') is null
     or auth.role() = 'service_role' then
    return new;
  end if;
  if new.status is distinct from old.status then
    raise exception 'claim status is managed server-side'
      using errcode = 'P0001';
  end if;
  if new.review_token is distinct from old.review_token
     or new.review_token_expires_at is distinct from old.review_token_expires_at then
    raise exception 'claim review token is managed server-side'
      using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.protect_contract_end_date() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if new.contract_end_date is distinct from old.contract_end_date
     and nullif(current_setting('request.jwt.claims', true), '') is not null
     and auth.role() <> 'service_role' then
    raise exception 'The contract end date is set by the team admin in Settings.' using errcode = '42501';
  end if;
  return new;
end $$;

CREATE FUNCTION public.protect_general_sub_team() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if tg_op = 'DELETE' then
    if old.is_general and not public.team_wipe_in_progress(old.team_number) then
      raise exception 'The General sub-team cannot be deleted.';
    end if;
    return old;
  end if;
  if old.is_general and (
    new.name is distinct from old.name or
    new.color is distinct from old.color or
    new.is_general is distinct from old.is_general
  ) then
    raise exception 'The General sub-team''s name, color and is_general flag cannot be changed.';
  end if;
  return new;
end $$;

CREATE FUNCTION public.protect_idea_card_columns() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF nullif(current_setting('request.jwt.claims', true), '') IS NULL
     OR auth.role() = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NEW.is_general  IS DISTINCT FROM OLD.is_general  THEN RAISE EXCEPTION 'is_general is immutable'; END IF;
  IF NEW.team_number IS DISTINCT FROM OLD.team_number THEN RAISE EXCEPTION 'team_number is immutable'; END IF;
  IF NEW.created_by  IS DISTINCT FROM OLD.created_by  THEN RAISE EXCEPTION 'created_by is immutable'; END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION public.protect_invite_redemptions_count() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if nullif(current_setting('request.jwt.claims', true), '') is null
     or auth.role() = 'service_role' then
    return new;
  end if;
  if new.invite_redemptions_count is distinct from old.invite_redemptions_count then
    raise exception 'invite_redemptions_count is managed server-side'
      using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.protect_meeting_closed_at() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if nullif(current_setting('request.jwt.claims', true), '') is null
     or auth.role() = 'service_role' then
    return new;
  end if;
  if old.closed_at is not null
     and new.closed_at is distinct from old.closed_at then
    raise exception 'closed meetings cannot be re-opened'
      using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.protect_poll_content() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if nullif(current_setting('request.jwt.claims', true), '') is null then return new; end if;
  if auth.role() = 'service_role' then return new; end if;
  if new.question is distinct from old.question
     or new.options is distinct from old.options
     or new.poll_type is distinct from old.poll_type
     or new.channel_id is distinct from old.channel_id
     or new.announcement_id is distinct from old.announcement_id
     or new.message_id is distinct from old.message_id
     or new.created_by is distinct from old.created_by then
    raise exception 'Only a poll''s closing fields can be changed' using errcode = '42501';
  end if;
  if new.closes_at is distinct from old.closes_at then
    if new.closes_at is null or new.closes_at > now() + interval '1 minute' then
      raise exception 'AUTON_POLL_CLOSE_ONLY: a poll can only be closed' using errcode = '42501';
    end if;
    if old.closes_at is not null and old.closes_at <= now() then
      raise exception 'AUTON_POLL_CLOSE_ONLY: this poll is already closed' using errcode = '42501';
    end if;
    if new.closed_by is distinct from auth.uid() then
      raise exception 'AUTON_POLL_CLOSE_ONLY: closed_by must be you' using errcode = '42501';
    end if;
  elsif new.closed_by is distinct from old.closed_by then
    raise exception 'AUTON_POLL_CLOSE_ONLY: a poll can only be closed' using errcode = '42501';
  end if;
  return new;
end $$;

CREATE FUNCTION public.protect_profile_age_verified_at() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if nullif(current_setting('request.jwt.claims', true), '') is null
     or auth.role() = 'service_role' then
    return new;
  end if;
  if new.age_verified_at is distinct from old.age_verified_at then
    raise exception 'age_verified_at cannot be changed after account creation'
      using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.protect_profile_is_admin() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if nullif(current_setting('request.jwt.claims', true), '') is null
     or auth.role() = 'service_role' then
    return new;
  end if;
  if new.is_admin is distinct from old.is_admin then
    raise exception 'is_admin is managed server-side'
      using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.protect_signin_columns() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.clock_in_at := now();
    new.clock_out_at := null;
    new.auto_closed := false;
    new.adjusted_by := null;
    new.source := 'code';
    new.kiosk_session_id := null;
    new.clock_out_source := null;
    new.clock_out_kiosk_session_id := null;
    new.location_id := null;
    new.location_name := null;
    new.needs_review := false;
    new.reviewed_at := null;
    new.reviewed_by := null;
    return new;
  end if;
  if new.meeting_id       is distinct from old.meeting_id       or
     new.user_id          is distinct from old.user_id          or
     new.clock_in_at      is distinct from old.clock_in_at      or
     new.auto_closed      is distinct from old.auto_closed      or
     new.sub_team_id      is distinct from old.sub_team_id      or
     new.adjusted_by      is distinct from old.adjusted_by      or
     new.source           is distinct from old.source           or
     new.kiosk_session_id is distinct from old.kiosk_session_id or
     new.location_id      is distinct from old.location_id      or
     new.location_name    is distinct from old.location_name    or
     new.needs_review     is distinct from old.needs_review     or
     new.reviewed_at      is distinct from old.reviewed_at      or
     new.reviewed_by      is distinct from old.reviewed_by      then
    raise exception 'signin columns meeting_id, user_id, clock_in_at, auto_closed, sub_team_id, adjusted_by, source, location and review are immutable'
      using errcode = 'P0001';
  end if;
  if old.clock_out_at is not null then
    if new.clock_out_at is distinct from old.clock_out_at
       or new.clock_out_source is distinct from old.clock_out_source
       or new.clock_out_kiosk_session_id is distinct from old.clock_out_kiosk_session_id then
      raise exception 'a closed sign-in can only be changed by an hours adjustment' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if new.clock_out_at is not null then
    new.clock_out_at := now();
    new.clock_out_source := 'self';
  else
    new.clock_out_source := null;
  end if;
  new.clock_out_kiosk_session_id := null;
  return new;
end $$;

CREATE FUNCTION public.protect_team_admin_row() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if old.role = 'team_admin'
     and nullif(current_setting('request.jwt.claims', true), '') is not null
     and auth.role() <> 'service_role' then
    raise exception 'The team admin must transfer the role to another adult before leaving the team.'
      using errcode = '42501';
  end if;
  return old;
end $$;

CREATE FUNCTION public.publish_form_version(p_team integer, p_season integer, p_expected timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid     uuid := auth.uid();
  v_draft   public.match_form_versions%rowtype;
  v_next    integer;
  v_problem text;
begin
  if v_uid is null or not public.has_team_perm(p_team, 'manage_projects_scouting') then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('match_form:' || p_team || ':' || p_season));
  select * into v_draft from public.match_form_versions
   where team_number = p_team and season = p_season and status = 'draft' for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_draft');
  end if;
  if p_expected is not null and v_draft.updated_at <> p_expected then
    return jsonb_build_object('ok', false, 'error', 'conflict', 'updated_at', v_draft.updated_at);
  end if;
  v_problem := public.match_form_problem(v_draft.fields);
  if v_problem is not null then
    return jsonb_build_object('ok', false, 'error', 'invalid', 'detail', v_problem);
  end if;
  select coalesce(max(version), 0) + 1 into v_next from public.match_form_versions
   where team_number = p_team and season = p_season and status = 'published';
  if v_next > 500 then
    return jsonb_build_object('ok', false, 'error', 'too_many_versions');
  end if;
  update public.match_form_versions
     set status = 'published', version = v_next, published_at = now(), published_by = v_uid
   where id = v_draft.id;
  return jsonb_build_object('ok', true, 'id', v_draft.id, 'version', v_next);
end $$;

CREATE FUNCTION public.purge_client_errors() RETURNS integer
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with d as (delete from public.client_errors
               where last_seen < now() - interval '30 days' or first_seen < now() - interval '90 days' returning 1)
  select count(*)::int from d
$$;

CREATE FUNCTION public.purge_false_alarm_flags() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  n integer;
begin
  if nullif(current_setting('request.jwt.claims', true), '') is not null and auth.role() <> 'service_role' then
    raise exception 'purge_false_alarm_flags is server-only' using errcode = '42501';
  end if;
  with gone as (
    delete from public.safety_flags
     where status = 'false_alarm' and handled_at < now() - interval '7 days'
    returning id, team_number
  )
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  select null, 'safety_flag_deleted', 'safety_flag', id::text,
         jsonb_build_object('team_number', team_number, 'reason', 'false_alarm_7_days')
    from gone;
  get diagnostics n = row_count;
  return n;
end $$;

CREATE FUNCTION public.purge_message_archive() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  n int;
  v_files uuid[];
begin
  with gone as (
    delete from public.message_archive where archived_at < now() - interval '1 year'
    returning attachment_id
  )
  select count(*), array_agg(distinct attachment_id) filter (where attachment_id is not null)
    into n, v_files from gone;
  delete from public.team_files f
   where f.id = any (coalesce(v_files, '{}'::uuid[])) and f.context = 'chat'
     and not exists (select 1 from public.messages m where m.attachment_id = f.id)
     and not exists (select 1 from public.message_archive a where a.attachment_id = f.id);
  return n;
end $$;

CREATE FUNCTION public.raise_safety_flag(p_team integer, p_user uuid, p_category text, p_phrase text, p_text text, p_source_table text, p_source_id uuid, p_source_column text, p_context jsonb, p_blocked boolean) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_id uuid;
begin
  if p_team is null or not exists (select 1 from public.teams where team_number = p_team) then
    return null;
  end if;
  insert into public.safety_flags (team_number, user_id, category, matched_phrase, snapshot, source_table,
                                   source_id, source_column, context, blocked)
  values (p_team, p_user, p_category, p_phrase, left(coalesce(p_text, ''), 4000), p_source_table,
          p_source_id, p_source_column, coalesce(p_context, '{}'::jsonb), p_blocked)
  returning id into v_id;

  insert into public.notifications (user_id, kind, payload, team_number)
  select c, 'safety_flag', jsonb_build_object('flag_id', v_id), p_team
    from public.safety_contact_ids(p_team) as c;

  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (p_user, 'safety_flag_raised', 'safety_flag', v_id::text,
          jsonb_build_object('team_number', p_team, 'category', p_category, 'blocked', p_blocked,
                             'source_table', p_source_table));
  return v_id;
end;
$$;

CREATE FUNCTION public.realtime_broadcast_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  r record;
  topic text;
  payload jsonb;
  ch uuid;
begin
  if coalesce(current_setting('auton.team_wipe', true), '') <> '' then return null; end if;
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  payload := jsonb_build_object('table', tg_table_name, 'op', tg_op, 'id', r.id);

  if tg_table_name = 'meetings' then
    topic := 'team:' || r.team_number;
  elsif tg_table_name = 'announcements' then
    topic := 'team:' || r.team_number;
    payload := payload || jsonb_build_object('author_id', r.author_id);
  elsif tg_table_name = 'messages' then
    topic := 'chat:' || r.channel_id;
    payload := payload || jsonb_build_object('channel_id', r.channel_id, 'author_id', r.author_id);
  elsif tg_table_name = 'message_reactions' then
    select m.channel_id into ch from public.messages m where m.id = r.message_id;
    if ch is null then return null; end if;
    topic := 'chat:' || ch;
    payload := payload || jsonb_build_object('message_id', r.message_id);
  elsif tg_table_name = 'polls' then
    topic := 'chat:' || r.channel_id;
    payload := payload || jsonb_build_object('channel_id', r.channel_id);
  elsif tg_table_name = 'poll_votes' then
    select p.channel_id into ch from public.polls p where p.id = r.poll_id;
    if ch is null then return null; end if;
    topic := 'chat:' || ch;
    payload := payload || jsonb_build_object('poll_id', r.poll_id, 'user_id', r.user_id);
  elsif tg_table_name = 'notifications' then
    if r.user_id is null then return null; end if;
    topic := 'user:' || r.user_id;
  else
    return null;
  end if;

  perform realtime.send(payload, 'change', topic, true);
  return null;
end $$;

CREATE FUNCTION public.realtime_topic_allowed(p_topic text) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  m text[];
  uuid_re constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
begin
  if p_topic is null or auth.uid() is null then return false; end if;
  m := regexp_match(p_topic, '^team:([0-9]{1,9})$');
  if m is not null then return public.is_team_member(m[1]::integer); end if;
  m := regexp_match(p_topic, '^chat:(' || uuid_re || ')$');
  if m is not null then return public.is_channel_member(m[1]::uuid); end if;
  m := regexp_match(p_topic, '^user:(' || uuid_re || ')$');
  if m is not null then return m[1]::uuid = auth.uid(); end if;
  return false;
end $_$;

CREATE FUNCTION public.record_client_error(p_fingerprint text, p_type text, p_message text, p_frames text, p_route text, p_build text, p_browser text, p_os text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  update public.client_errors
     set count = least(count + 1, 1000000000), last_seen = now()
   where fingerprint = p_fingerprint;
  if found then return true; end if;
  if (select count(*) from public.client_errors where first_seen > now() - interval '1 day') >= 500
     or (select count(*) from public.client_errors) >= 10000 then
    return false;
  end if;
  insert into public.client_errors (fingerprint, error_type, message, frames, route, build, browser, os)
  values (p_fingerprint, left(p_type, 80), left(p_message, 300), left(p_frames, 1200),
          left(p_route, 120), left(p_build, 40), left(p_browser, 40), left(p_os, 40))
  on conflict (fingerprint) do update set count = public.client_errors.count + 1, last_seen = now();
  return true;
end $$;

CREATE FUNCTION public.record_membership_history() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if tg_op = 'INSERT' then
    insert into public.membership_history (user_id, team_number, role, joined_at)
    values (new.user_id, new.team_number, new.role, coalesce(new.joined_at, now()))
    on conflict (user_id, team_number) where left_at is null do update set role = excluded.role;
    return null;
  elsif tg_op = 'UPDATE' then
    update public.membership_history set role = new.role
     where user_id = new.user_id and team_number = new.team_number and left_at is null;
    return null;
  end if;
  update public.membership_history set left_at = now()
   where user_id = old.user_id and team_number = old.team_number and left_at is null;
  return null;
end $$;

CREATE FUNCTION public.record_scheduled_call_results() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare n integer := 0;
begin
  if to_regclass('net._http_response') is not null then
    execute $q$
      update public.scheduled_calls s
         set status_code = r.status_code, timed_out = coalesce(r.timed_out, false),
             error = case when r.error_msg is null then null else left(r.error_msg, 200) end
        from net._http_response r
       where r.id = s.request_id and s.status_code is null and s.error is null$q$;
    get diagnostics n = row_count;
  end if;
  update public.scheduled_calls set error = 'no response recorded'
   where status_code is null and error is null and called_at < now() - interval '2 hours';
  delete from public.scheduled_calls where called_at < now() - interval '30 days';
  return n;
end $_$;

CREATE FUNCTION public.redact_old_audit_ips() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  n integer;
begin
  if nullif(current_setting('request.jwt.claims', true), '') is not null
     and auth.role() <> 'service_role' then
    raise exception 'redact_old_audit_ips is server-only' using errcode = '42501';
  end if;
  update public.audit_log
     set detail = detail - 'ip' - 'redeemed_ip' - 'reviewer_ip'
   where created_at < now() - interval '90 days'
     and jsonb_typeof(detail) = 'object'
     and detail ?| array['ip', 'redeemed_ip', 'reviewer_ip'];
  get diagnostics n = row_count;
  return n;
end $$;

CREATE FUNCTION public.redeem_auditor_invite(p_code text, p_adult boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := (select auth.uid());
  v_inv public.auditor_invites;
  v_att public.auditor_invite_attempts;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  if not coalesce(p_adult, false) then
    return jsonb_build_object('ok', false, 'error', 'adult');
  end if;
  if exists (select 1 from public.team_members where user_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'on_a_team');
  end if;
  if exists (select 1 from public.team_auditors where user_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'already_auditor');
  end if;
  select * into v_att from public.auditor_invite_attempts where user_id = v_uid for update;
  if found and v_att.window_start > now() - interval '15 minutes' and v_att.failures >= 10 then
    return jsonb_build_object('ok', false, 'error', 'slow_down');
  end if;
  v_inv := public.auditor_invite_for(p_code);
  if v_inv.id is null then
    insert into public.auditor_invite_attempts (user_id, window_start, failures) values (v_uid, now(), 1)
    on conflict (user_id) do update
       set failures = case when public.auditor_invite_attempts.window_start > now() - interval '15 minutes'
                           then public.auditor_invite_attempts.failures + 1 else 1 end,
           window_start = case when public.auditor_invite_attempts.window_start > now() - interval '15 minutes'
                               then public.auditor_invite_attempts.window_start else now() end;
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;
  update public.auditor_invites set used_at = now(), used_by = v_uid where id = v_inv.id and used_at is null;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;
  insert into public.team_auditors (team_number, user_id, invited_by)
  values (v_inv.team_number, v_uid, v_inv.created_by);
  delete from public.auditor_invite_attempts where user_id = v_uid;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (v_uid, 'auditor_added', 'team', v_inv.team_number::text,
          jsonb_build_object('user_id', v_uid, 'invite_id', v_inv.id, 'via', 'redeem'));
  return jsonb_build_object('ok', true, 'team_number', v_inv.team_number);
exception when sqlstate 'P0001' then
  return jsonb_build_object('ok', false, 'error', 'not_allowed');
end $$;

CREATE FUNCTION public.refuse_form_change_when_off() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if (new.status, new.fields, new.form_text) is distinct from (old.status, old.fields, old.form_text)
     and not public.team_module_on_raw(new.team_number, 'scouting.match_form') then
    raise exception 'AUTON_MODULE_OFF: this part of AUTON is turned off for the team' using errcode = '42501';
  end if;
  return new;
end $$;

CREATE FUNCTION public.refuse_internal_team_claim() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if exists (select 1 from public.teams t where t.team_number = new.team_number and t.internal) then
    raise exception 'AUTON_CLAIM_INTERNAL: team % cannot be claimed', new.team_number
      using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.refuse_when_module_off() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_new jsonb := to_jsonb(new);
  v_team integer;
  v_keys text[];
  v_chan uuid;
  v_type text;
begin
  case tg_argv[0]
    when 'team' then
      v_team := (v_new->>'team_number')::integer;
    when 'chat_channel' then
      if (v_new->>'channel_type') is distinct from 'standard' then return new; end if;
      v_team := (v_new->>'team_number')::integer; v_keys := array['chat.channels'];
    when 'channel' then
      if tg_table_name = 'channel_members' then return new; end if;
      v_chan := (v_new->>'channel_id')::uuid;
    when 'message' then
      select m.channel_id into v_chan from public.messages m where m.id = (v_new->>'message_id')::uuid;
    when 'poll' then
      select coalesce(c.team_number, a.team_number),
             array['chat.polls', case when c.id is not null then public.channel_feature(c.channel_type::text) else 'chat.announcements' end]
        into v_team, v_keys
        from (select 1) d
        left join public.channels c on c.id = (v_new->>'channel_id')::uuid
        left join public.announcements a on a.id = (v_new->>'announcement_id')::uuid;
      if v_team is not null and not (public.team_module_on_raw(v_team, v_keys[1]) and public.team_module_on_raw(v_team, v_keys[2])) then
        raise exception 'AUTON_MODULE_OFF: this part of AUTON is turned off for the team' using errcode = '42501';
      end if;
      return new;
    when 'poll_vote' then
      select coalesce(c.team_number, a.team_number),
             array['chat.polls', case when c.id is not null then public.channel_feature(c.channel_type::text) else 'chat.announcements' end]
        into v_team, v_keys
        from public.polls p
        left join public.channels c on c.id = p.channel_id
        left join public.announcements a on a.id = p.announcement_id
       where p.id = (v_new->>'poll_id')::uuid;
      if v_team is not null and not (public.team_module_on_raw(v_team, v_keys[1]) and public.team_module_on_raw(v_team, v_keys[2])) then
        raise exception 'AUTON_MODULE_OFF: this part of AUTON is turned off for the team' using errcode = '42501';
      end if;
      return new;
    when 'project' then
      select p.team_number into v_team from public.projects p where p.id = (v_new->>'project_id')::uuid;
    when 'task' then
      select p.team_number into v_team from public.project_tasks t join public.projects p on p.id = t.project_id
       where t.id = (v_new->>'task_id')::uuid;
    when 'build_entry' then
      select e.team_number into v_team from public.build_log_entries e where e.id = (v_new->>'entry_id')::uuid;
    when 'build_comment' then
      select e.team_number into v_team from public.build_log_comments c join public.build_log_entries e on e.id = c.entry_id
       where c.id = (v_new->>'comment_id')::uuid;
    when 'meeting' then
      select m.team_number into v_team from public.meetings m where m.id = (v_new->>'meeting_id')::uuid;
    when 'idea_card' then
      select c.team_number into v_team from public.idea_cards c where c.id = (v_new->>'card_id')::uuid;
    when 'team_file' then
      if not public.team_file_on_raw((v_new->>'team_number')::integer, v_new->>'context', nullif(v_new->>'context_id', '')::uuid) then
        raise exception 'AUTON_MODULE_OFF: this part of AUTON is turned off for the team' using errcode = '42501';
      end if;
      return new;
    else
      raise exception 'AUTON_MODULE_OFF: unknown area %', tg_argv[0];
  end case;
  if v_chan is not null then
    select c.team_number, public.channel_feature(c.channel_type::text) into v_team, v_type
      from public.channels c where c.id = v_chan;
    v_keys := array[v_type];
  end if;
  if v_keys is null then v_keys := string_to_array(tg_argv[1], ','); end if;
  if v_team is not null and v_keys is not null and not public.team_any_on_raw(v_team, v_keys) then
    raise exception 'AUTON_MODULE_OFF: this part of AUTON is turned off for the team' using errcode = '42501';
  end if;
  return new;
end $$;

CREATE FUNCTION public.remove_auditor(p_team integer, p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare n int;
begin
  if not public.is_team_admin(p_team) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed');
  end if;
  delete from public.team_auditors where team_number = p_team and user_id = p_user;
  get diagnostics n = row_count;
  if n = 0 then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values ((select auth.uid()), 'auditor_removed', 'team', p_team::text, jsonb_build_object('user_id', p_user));
  return jsonb_build_object('ok', true);
end $$;

CREATE FUNCTION public.require_age_attestation() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_raw text := coalesce(new.raw_user_meta_data, '{}'::jsonb)->>'age_verified_at';
  v_ts  timestamptz;
begin
  if exists (select 1 from public.server_created_accounts s
              where s.email = lower(new.email) and s.expires_at > now()) then
    return new;
  end if;
  begin
    v_ts := v_raw::timestamptz;
  exception when others then
    v_ts := null;
  end;
  if v_ts is null then
    raise exception 'AUTON_SIGNUP_AGE: confirm that you are 13 or older' using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.review_open_signin(p_signin uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid  uuid := auth.uid();
  v_team integer;
  v_flag boolean;
begin
  select m.team_number, s.needs_review into v_team, v_flag
    from public.signins s join public.meetings m on m.id = s.meeting_id where s.id = p_signin;
  if v_uid is null or v_team is null or not public.is_team_adult(v_team) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if public.team_is_read_only(v_team) then
    return jsonb_build_object('ok', false, 'error', 'read_only');
  end if;
  if not v_flag then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  update public.signins set needs_review = false, reviewed_at = now(), reviewed_by = v_uid where id = p_signin;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (v_uid, 'open_hours_review', 'signin', p_signin::text, jsonb_build_object('team_number', v_team));
  return jsonb_build_object('ok', true);
end $$;

CREATE FUNCTION public.revoke_auditor_invite(p_invite uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_team integer;
begin
  select team_number into v_team from public.auditor_invites where id = p_invite;
  if v_team is null or not public.is_team_admin(v_team) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed');
  end if;
  update public.auditor_invites set revoked_at = now()
   where id = p_invite and used_at is null and revoked_at is null;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values ((select auth.uid()), 'auditor_invite_revoked', 'team', v_team::text, jsonb_build_object('invite_id', p_invite));
  return jsonb_build_object('ok', true);
end $$;

CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;

CREATE FUNCTION public.rotate_scout_key_on_password() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  begin
    if new.encrypted_password is distinct from old.encrypted_password then
      delete from public.scout_signing_keys where user_id = new.id;
    end if;
  exception when others then
    raise warning 'rotate_scout_key_on_password skipped: %', sqlstate;
  end;
  return new;
end $$;

CREATE FUNCTION public.rotate_scout_key_on_signout() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  begin
    delete from public.scout_signing_keys k
     where k.user_id in (select distinct o.user_id from old_sessions o)
       and not exists (select 1 from auth.sessions s where s.user_id = k.user_id);
  exception when others then
    raise warning 'rotate_scout_key_on_signout skipped: %', sqlstate;
  end;
  return null;
end $$;

CREATE FUNCTION public.run_scheduled(p_fn text, p_mode text DEFAULT NULL::text, p_timeout_ms integer DEFAULT 120000) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_url text;
  v_key text;
  v_req bigint;
  v_allowed constant text[] := array[
    'send-meeting-reminders:', 'check-overdue-tasks:', 'close-ended-meetings:',
    'safety-alerts:alerts', 'safety-alerts:daily', 'account-lifecycle:', 'account-lifecycle:claim_new',
    'weekly-checkin:', 'stats-refresh:events', 'stats-refresh:daily', 'contract-lifecycle:',
    'team-overview-batch:collect', 'team-overview-batch:submit_if_due', 'purge-old-data:'];
begin
  if (p_fn || ':' || coalesce(p_mode, '')) <> all (v_allowed) then
    raise exception 'run_scheduled: % % is not a scheduled call', p_fn, coalesce(p_mode, '');
  end if;
  begin
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'auton_functions_url' limit 1;
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'CRON_KEY' limit 1;
  exception when others then
    v_url := null;
  end;
  if v_url is null or coalesce(v_key, '') = '' then
    insert into public.scheduled_calls (fn, mode, error) values (p_fn, p_mode, 'not configured: Vault secret missing');
    return null;
  end if;
  v_req := net.http_post(
    url := rtrim(v_url, '/') || '/' || p_fn,
    body := case when p_mode is null then '{}'::jsonb else jsonb_build_object('mode', p_mode) end,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'),
    timeout_milliseconds := greatest(5000, least(p_timeout_ms, 400000)));
  insert into public.scheduled_calls (fn, mode, request_id) values (p_fn, p_mode, v_req);
  return v_req;
end $$;

CREATE FUNCTION public.safety_alert_now() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_url text;
  v_key text;
begin
  if new.category <> 'self_harm' then
    return null;
  end if;
  begin
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'auton_functions_url' limit 1;
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'DB_TRIGGER_KEY' limit 1;
    if v_url is null or v_key is null or v_key = '' then
      return null;
    end if;
    perform net.http_post(
      url := rtrim(v_url, '/') || '/safety-alerts',
      body := jsonb_build_object('mode', 'alerts', 'flag_ids', jsonb_build_array(new.id)),
      headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'),
      timeout_milliseconds := 10000
    );
  exception when others then
    null;
  end;
  return null;
end $$;

CREATE FUNCTION public.safety_contact_ids(p_team integer) RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select m.user_id from public.team_members m
   where m.team_number = p_team
     and (m.role = 'team_admin'
          or (m.role = 'mentor'
              and (m.is_backup_admin
                   or exists (select 1 from public.safety_contacts c
                               where c.team_number = p_team and c.user_id = m.user_id))))
$$;

CREATE FUNCTION public.safety_phrase_list() RETURNS TABLE(ord integer, category text, phrase text, not_after text[], not_before text[])
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
select null::integer, null::text, null::text, null::text[], null::text[] where false
$$;

CREATE FUNCTION public.safety_row_context(p_table text, p_row jsonb) RETURNS TABLE(team_number integer, author uuid, context jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_team    integer := (p_row ->> 'team_number')::integer;
  v_author  uuid;
  v_proj    text;
  v_context jsonb := jsonb_build_object('table', p_table, 'id', p_row ->> 'id');
begin
  v_author := coalesce(nullif(p_row ->> 'author_id', '')::uuid, nullif(p_row ->> 'created_by', '')::uuid,
                       nullif(p_row ->> 'scout_id', '')::uuid, nullif(p_row ->> 'updated_by', '')::uuid,
                       nullif(p_row ->> 'uploader_id', '')::uuid, nullif(p_row ->> 'added_by', '')::uuid);
  case p_table
    when 'messages' then
      select c.team_number into v_team from public.channels c where c.id = (p_row ->> 'channel_id')::uuid;
      v_context := v_context || jsonb_build_object('channel_id', p_row ->> 'channel_id');
    when 'polls' then
      select c.team_number into v_team from public.channels c where c.id = (p_row ->> 'channel_id')::uuid;
      if v_team is null then
        select a.team_number into v_team from public.announcements a where a.id = (p_row ->> 'announcement_id')::uuid;
      end if;
      v_context := v_context || jsonb_build_object('channel_id', p_row ->> 'channel_id');
    when 'meeting_notes' then
      select m.team_number into v_team from public.meetings m where m.id = (p_row ->> 'meeting_id')::uuid;
      v_context := v_context || jsonb_build_object('meeting_id', p_row ->> 'meeting_id');
    when 'task_comments' then
      select p.team_number, t.project_id::text into v_team, v_proj
        from public.project_tasks t join public.projects p on p.id = t.project_id
       where t.id = (p_row ->> 'task_id')::uuid;
      v_context := v_context || jsonb_build_object('project_id', v_proj);
    when 'project_tasks', 'project_links' then
      select p.team_number into v_team from public.projects p where p.id = (p_row ->> 'project_id')::uuid;
      v_context := v_context || jsonb_build_object('project_id', p_row ->> 'project_id');
    when 'build_log_comments' then
      select e.team_number into v_team from public.build_log_entries e where e.id = (p_row ->> 'entry_id')::uuid;
      v_context := v_context || jsonb_build_object('entry_id', p_row ->> 'entry_id');
    when 'sub_team_links' then
      select s.team_number into v_team from public.sub_teams s where s.id = (p_row ->> 'sub_team_id')::uuid;
    when 'idea_comments', 'idea_links' then
      select i.team_number into v_team from public.idea_cards i where i.id = (p_row ->> 'card_id')::uuid;
    when 'profiles' then
      v_author := (p_row ->> 'id')::uuid;
      select m.team_number into v_team from public.team_members m where m.user_id = v_author limit 1;
    else
      null;
  end case;
  if p_table in ('projects', 'meetings', 'build_log_entries') then
    v_context := v_context || jsonb_build_object(p_table || '_id', p_row ->> 'id');
  end if;
  team_number := v_team;
  author := coalesce(auth.uid(), v_author);
  context := v_context;
  return next;
end;
$$;

CREATE FUNCTION public.safety_squeeze(words text[]) RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select coalesce(array_agg(regexp_replace(w, '(.)\1+', '\1', 'g') order by i), '{}')
    from unnest(words) with ordinality as u(w, i)
$$;

CREATE FUNCTION public.safety_text_check(t text) RETURNS TABLE(category text, phrase text)
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $_$
begin
  return;
end
$_$;

CREATE FUNCTION public.safety_words(t text) RETURNS text[]
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $_$
declare
  s     text;
  raw   text[];
  w     text;
  run   text[] := '{}';
  words text[] := '{}';
begin
  if t is null or t = '' then
    return '{}';
  end if;
  s := lower(t);
  s := translate(
    s,
    'àáâãäåāăąçćčďèéêëēĕėęěìíîïĩīĭįıñńňòóôõöøōŏőŕřśšşťùúûüũūŭůűųýÿźżžａｂｃｄｅｆｇｈｉｊｋｌｍｎｏｐｑｒｓｔｕｖｗｘｙｚ０１２３４５６７８９',
    'aaaaaaaaacccdeeeeeeeeeiiiiiiiiinnnooooooooorrssstuuuuuuuuuuyyzzzabcdefghijklmnopqrstuvwxyz0123456789'
  );
  s := regexp_replace(s, '[̀-ͯ​-‍⁠﻿]', '', 'g');
  s := regexp_replace(s, '[''‘’`]', '', 'g');
  select coalesce(string_agg(
           case when m.tok[1] ~ '[a-z]' and m.tok[1] ~ '[0-9@$]'
                then translate(m.tok[1], '013457@$', 'oieastas')
                else m.tok[1] end,
           '' order by m.ord), '')
    into s
    from regexp_matches(s, '[[:space:]]+|[^[:space:]]+', 'g') with ordinality as m(tok, ord);
  s := btrim(regexp_replace(s, '[^a-z0-9]+', ' ', 'g'));
  if s = '' then
    return '{}';
  end if;
  raw := string_to_array(s, ' ');
  foreach w in array raw loop
    if length(w) = 1 and w ~ '^[a-z]$' then
      run := run || w;
    else
      if coalesce(array_length(run, 1), 0) >= 3 then
        words := words || array_to_string(run, '');
      else
        words := words || run;
      end if;
      run := '{}';
      words := words || w;
    end if;
  end loop;
  if coalesce(array_length(run, 1), 0) >= 3 then
    words := words || array_to_string(run, '');
  else
    words := words || run;
  end if;
  return words;
end;
$_$;

CREATE FUNCTION public.save_form_draft(p_team integer, p_season integer, p_fields jsonb, p_expected timestamp with time zone DEFAULT NULL::timestamp with time zone, p_based_on_version uuid DEFAULT NULL::uuid, p_based_on_template uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid     uuid := auth.uid();
  v_problem text;
  v_draft   public.match_form_versions%rowtype;
  v_id      uuid;
  v_at      timestamptz;
begin
  if v_uid is null or not public.has_team_perm(p_team, 'manage_projects_scouting') then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_season is null or p_season not between extract(year from now())::int - 1 and extract(year from now())::int + 1 then
    return jsonb_build_object('ok', false, 'error', 'invalid', 'detail', 'bad season');
  end if;
  v_problem := public.match_form_problem(p_fields);
  if v_problem is not null then
    return jsonb_build_object('ok', false, 'error', 'invalid', 'detail', v_problem);
  end if;
  if p_based_on_version is not null and not exists (
       select 1 from public.match_form_versions v where v.id = p_based_on_version and v.team_number = p_team) then
    return jsonb_build_object('ok', false, 'error', 'invalid', 'detail', 'unknown version');
  end if;
  if p_based_on_template is not null and not exists (
       select 1 from public.match_form_templates t where t.id = p_based_on_template and t.published_at is not null) then
    return jsonb_build_object('ok', false, 'error', 'invalid', 'detail', 'unknown template');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('match_form:' || p_team || ':' || p_season));
  select * into v_draft from public.match_form_versions
   where team_number = p_team and season = p_season and status = 'draft' for update;
  if found and p_expected is not null and v_draft.updated_at <> p_expected then
    return jsonb_build_object('ok', false, 'error', 'conflict', 'updated_at', v_draft.updated_at);
  end if;

  begin
    if found then
      update public.match_form_versions
         set fields = p_fields, form_text = public.match_form_text(p_fields), author_id = v_uid, updated_at = now(),
             based_on_version = coalesce(p_based_on_version, based_on_version),
             based_on_template = coalesce(p_based_on_template, based_on_template)
       where id = v_draft.id
      returning id, updated_at into v_id, v_at;
    else
      insert into public.match_form_versions (team_number, season, fields, form_text, based_on_version, based_on_template, created_by, author_id)
      values (p_team, p_season, p_fields, public.match_form_text(p_fields), p_based_on_version, p_based_on_template, v_uid, v_uid)
      returning id, updated_at into v_id, v_at;
    end if;
  exception when sqlstate 'P0001' then
    if sqlerrm like 'Content not allowed%' then
      return jsonb_build_object('ok', false, 'error', 'not_allowed');
    end if;
    raise;
  end;
  if v_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_allowed');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'updated_at', v_at);
end $$;

CREATE FUNCTION public.schedule_auditor_account_deletion() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not exists (select 1 from public.profiles where id = old.user_id)
     or exists (select 1 from public.team_members where user_id = old.user_id)
     or exists (select 1 from public.profiles where id = old.user_id and is_admin) then
    return null;
  end if;
  insert into public.account_deletion_schedule (user_id, reason)
  values (old.user_id, case when public.team_wipe_in_progress(old.team_number) then 'team_wiped' else 'removed' end)
  on conflict (user_id) do update
     set reason = excluded.reason, teamless_since = now(), delete_after = now() + interval '30 days',
         notice_sent_at = null, reminder_sent_at = null;
  return null;
end $$;

CREATE FUNCTION public.schedule_deletion_on_claim_declined() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.status = 'rejected' and old.status is distinct from 'rejected'
     and exists (select 1 from public.profiles where id = new.claimer_id and not is_admin)
     and not exists (select 1 from public.team_members where user_id = new.claimer_id)
     and not exists (select 1 from public.team_claims
                      where claimer_id = new.claimer_id and status = 'pending' and id <> new.id) then
    insert into public.account_deletion_schedule (user_id, reason)
    values (new.claimer_id, 'claim_declined')
    on conflict (user_id) do update
       set reason = excluded.reason, teamless_since = now(),
           delete_after = now() + interval '30 days',
           notice_sent_at = null, reminder_sent_at = null;
  end if;
  return null;
end $$;

CREATE FUNCTION public.schedule_teamless_account_deletion() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_reason text;
begin
  if not exists (select 1 from public.profiles where id = old.user_id) then
    return null;
  end if;
  if exists (select 1 from public.team_members where user_id = old.user_id) then
    return null;
  end if;
  if exists (select 1 from public.profiles where id = old.user_id and is_admin) then
    return null;
  end if;
  v_reason := case
    when public.team_wipe_in_progress(old.team_number) then 'team_wiped'
    when old.user_id = (select auth.uid()) then 'left'
    else 'removed'
  end;
  insert into public.account_deletion_schedule (user_id, reason)
  values (old.user_id, v_reason)
  on conflict (user_id) do update
     set reason = excluded.reason, teamless_since = now(),
         delete_after = now() + interval '30 days',
         notice_sent_at = null, reminder_sent_at = null;
  return null;
end $$;

CREATE FUNCTION public.scheduled_call_failures(p_since timestamp with time zone) RETURNS TABLE(fn text, mode text, failures bigint, last_status integer, last_error text, last_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select s.fn, s.mode, count(*),
         (array_agg(s.status_code order by s.called_at desc))[1],
         (array_agg(s.error order by s.called_at desc))[1],
         max(s.called_at)
    from public.scheduled_calls s
   where s.called_at >= p_since
     and (s.error is not null or s.timed_out or s.status_code not between 200 and 299)
   group by s.fn, s.mode
   order by 1, 2
$$;

CREATE FUNCTION public.scouting_entries_form_version_check() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.form_version_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.form_version_id is not distinct from old.form_version_id then return new; end if;
  if tg_op = 'UPDATE' and nullif(current_setting('request.jwt.claims', true), '') is not null
     and auth.role() <> 'service_role' then
    raise exception 'AUTON_FORM: an entry keeps the form version it was saved with' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.match_form_versions v
                  where v.id = new.form_version_id and v.team_number = new.team_number
                    and v.season = new.season and v.status = 'published') then
    raise exception 'AUTON_FORM: that form version is not a published form of this team and season' using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.scouting_entries_lock_identity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if nullif(current_setting('request.jwt.claims', true), '') is null
    or auth.role() = 'service_role'
  then
    return new;
  end if;
  if new.team_number is distinct from old.team_number
    or new.scout_id is distinct from old.scout_id
    or new.event_key is distinct from old.event_key
    or new.match_key is distinct from old.match_key
    or new.target_team is distinct from old.target_team
    or new.season is distinct from old.season
    or new.created_at is distinct from old.created_at
  then
    raise exception 'scouting_entries: only data may be updated';
  end if;
  return new;
end $$;

CREATE FUNCTION public.season_rollover(p_team_number integer, p_season integer, p_dry_run boolean DEFAULT true, p_title text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_counts jsonb;
  v_hours jsonb;
  v_build_log jsonb;
  v_scouting jsonb;
  v_budget jsonb;
  v_projects jsonb;
  v_inventory jsonb;
begin
  select jsonb_build_object(
    'hour_adjustments',     (select count(*) from hour_adjustments where team_number = p_team_number),
    'meetings',             (select count(*) from meetings where team_number = p_team_number),
    'signins',              (select count(*) from signins where meeting_id in (select id from meetings where team_number = p_team_number)),
    'meeting_rsvps',        (select count(*) from meeting_rsvps where team_number = p_team_number),
    'build_log_entries',    (select count(*) from build_log_entries where team_number = p_team_number),
    'scouting_entries',     (select count(*) from scouting_entries where team_number = p_team_number),
    'scouting_assignments', (select count(*) from scouting_assignments where team_number = p_team_number),
    'picklists',            (select count(*) from picklists where team_number = p_team_number),
    'channels',             (select count(*) from channels where team_number = p_team_number),
    'messages',             (select count(*) from messages where channel_id in (select id from channels where team_number = p_team_number)),
    'polls',                (select count(*) from polls
                              where channel_id in (select id from channels where team_number = p_team_number)
                                 or announcement_id in (select id from announcements where team_number = p_team_number)),
    'idea_cards',           (select count(*) from idea_cards where team_number = p_team_number),
    'idea_todos',           (select count(*) from idea_todos where team_number = p_team_number),
    'announcements',        (select count(*) from announcements where team_number = p_team_number),
    'notifications',        (select count(*) from notifications where team_number = p_team_number),
    'projects',             (select count(*) from projects where team_number = p_team_number),
    'project_tasks',        (select count(*) from project_tasks where project_id in (select id from projects where team_number = p_team_number)),
    'part_requests',        (select count(*) from part_requests where team_number = p_team_number),
    'budget_funding',       (select count(*) from budget_funding where team_number = p_team_number),
    'budget_expenses',      (select count(*) from budget_expenses where team_number = p_team_number),
    'budget_categories',    (select count(*) from budget_categories where team_number = p_team_number),
    'pit_scouting',         (select count(*) from pit_scouting where team_number = p_team_number),
    'our_robot',            (select count(*) from our_robot where team_number = p_team_number),
    'team_strategic_notes', (select count(*) from team_strategic_notes where team_number = p_team_number)
  ) into v_counts;

  if p_dry_run then
    return jsonb_build_object('dry_run', true, 'team_number', p_team_number, 'season', p_season, 'would_wipe', v_counts);
  end if;

  select coalesce(jsonb_agg(row_to_json(h)), '[]'::jsonb) into v_hours
  from (
    select tm.user_id, p.display_name,
      coalesce(sum(extract(epoch from (coalesce(s.clock_out_at, now()) - s.clock_in_at)) / 60), 0)::int as total_minutes
    from team_members tm
    join profiles p on p.id = tm.user_id
    left join signins s on s.user_id = tm.user_id
      and s.meeting_id in (select id from meetings where team_number = p_team_number)
    where tm.team_number = p_team_number
    group by tm.user_id, p.display_name
  ) h;

  select coalesce(jsonb_agg(row_to_json(b)), '[]'::jsonb) into v_build_log
  from (
    select title, created_at from build_log_entries where team_number = p_team_number order by created_at
  ) b;

  select coalesce(jsonb_agg(row_to_json(sc)), '[]'::jsonb) into v_scouting
  from (
    select tm.user_id, p.display_name, count(se.id) as matches_scouted
    from team_members tm
    join profiles p on p.id = tm.user_id
    left join scouting_entries se on se.scout_id = tm.user_id and se.team_number = p_team_number
    where tm.team_number = p_team_number
    group by tm.user_id, p.display_name
  ) sc;

  select jsonb_build_object(
    'total_funding',  coalesce((select sum(amount) from budget_funding  where team_number = p_team_number), 0),
    'total_expenses', coalesce((select sum(amount) from budget_expenses where team_number = p_team_number), 0),
    'remaining',      coalesce((select sum(amount) from budget_funding  where team_number = p_team_number), 0)
                    - coalesce((select sum(amount) from budget_expenses where team_number = p_team_number), 0)
  ) into v_budget;

  select jsonb_build_object(
    'total',           count(*),
    'complete',        count(*) filter (where status = 'complete'::project_status),
    'completion_rate', case when count(*) = 0 then 0
                            else round(100.0 * count(*) filter (where status = 'complete'::project_status) / count(*), 1)
                       end
  ) into v_projects
  from projects where team_number = p_team_number;

  select jsonb_build_object(
    'item_count',     count(*),
    'total_quantity', coalesce(sum(quantity), 0)
  ) into v_inventory
  from inventory_items where team_number = p_team_number;

  insert into season_archive (
    team_number, season, title, hours_by_member, build_log_entries, scouting_counts_by_member,
    budget_summary, project_summary, inventory_summary
  )
  values (
    p_team_number, p_season, p_title, v_hours, v_build_log, v_scouting,
    v_budget, v_projects, v_inventory
  );

  delete from hour_adjustments where team_number = p_team_number;
  delete from meeting_rsvps where team_number = p_team_number;
  delete from meetings where team_number = p_team_number;
  delete from build_log_entries where team_number = p_team_number;
  delete from scouting_entries where team_number = p_team_number;
  delete from scouting_assignments where team_number = p_team_number;
  delete from picklists where team_number = p_team_number;
  delete from channels where team_number = p_team_number;
  delete from idea_cards where team_number = p_team_number;
  delete from announcements where team_number = p_team_number;
  delete from notifications where team_number = p_team_number;

  delete from part_requests where team_number = p_team_number;
  delete from projects where team_number = p_team_number;
  delete from budget_expenses where team_number = p_team_number;
  delete from budget_funding where team_number = p_team_number;
  delete from budget_categories where team_number = p_team_number;
  delete from pit_scouting where team_number = p_team_number;
  delete from our_robot where team_number = p_team_number;
  delete from team_strategic_notes where team_number = p_team_number;

  insert into channels (team_number, name, auto_join, channel_type) values
    (p_team_number, 'team',          true,  'team'::channel_type),
    (p_team_number, 'mentors',       false, 'mentors'::channel_type),
    (p_team_number, 'leads',         false, 'leads'::channel_type),
    (p_team_number, 'announcements', false, 'announcements'::channel_type)
  on conflict (team_number, name) do nothing;

  insert into channel_members (channel_id, user_id, permission)
  select c.id, tm.user_id, 'messaging'::channel_permission
  from channels c
  join team_members tm on tm.team_number = c.team_number
  where c.team_number = p_team_number and c.auto_join = true
    and tm.role not in ('team_admin', 'mentor', 'pending_mentor')
  on conflict do nothing;

  return jsonb_build_object('dry_run', false, 'team_number', p_team_number, 'season', p_season, 'wiped', v_counts);
end;
$$;

CREATE FUNCTION public.set_attendance_pin(p_pin text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then
    return jsonb_build_object('ok', false, 'error', 'format');
  end if;
  insert into public.attendance_pins (user_id, pin_hash, failed_attempts, locked_until, updated_at)
  values (auth.uid(), extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), 0, null, now())
  on conflict (user_id) do update
    set pin_hash = excluded.pin_hash, failed_attempts = 0, locked_until = null, updated_at = now();
  return jsonb_build_object('ok', true);
end $_$;

CREATE FUNCTION public.set_build_log_snapshots() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  i int;
  n int;
begin
  if NEW.meeting_id is not null
     and (TG_OP = 'INSERT' or NEW.meeting_id is distinct from OLD.meeting_id) then
    select title into NEW.meeting_name_snapshot from public.meetings where id = NEW.meeting_id;
  end if;

  if NEW.sub_team_id is not null
     and (TG_OP = 'INSERT' or NEW.sub_team_id is distinct from OLD.sub_team_id) then
    select name into NEW.sub_team_name_snapshot from public.sub_teams where id = NEW.sub_team_id;
  end if;

  if TG_OP = 'INSERT' and NEW.project_ids is not null and coalesce(array_length(NEW.project_ids, 1), 0) > 0 then
    n := array_length(NEW.project_ids, 1);
    NEW.project_name_snapshots := array_fill(null::text, array[n]);
    for i in 1..n loop
      if NEW.project_ids[i] is not null then
        select title into NEW.project_name_snapshots[i] from public.projects where id = NEW.project_ids[i];
      end if;
    end loop;
  end if;

  return NEW;
end;
$$;

CREATE FUNCTION public.set_event_replay(p_team integer, p_event_key text, p_as_team integer, p_starts_at timestamp with time zone) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not public.event_replay_allowed(p_team) then
    raise exception 'AUTON_REPLAY: only support, on an internal team' using errcode = '42501';
  end if;
  if p_starts_at is null or p_starts_at < now() - interval '1 day' or p_starts_at > now() + interval '2 days' then
    raise exception 'AUTON_REPLAY: the start must be today or tomorrow' using errcode = 'P0001';
  end if;
  insert into public.event_replays (team_number, event_key, as_team, starts_at, set_by, updated_at)
  values (p_team, lower(p_event_key), p_as_team, p_starts_at, (select auth.uid()), now())
  on conflict (team_number) do update
    set event_key = excluded.event_key, as_team = excluded.as_team,
        starts_at = excluded.starts_at, set_by = excluded.set_by, updated_at = now();
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values ((select auth.uid()), 'event_replay_set', 'team', p_team::text,
          jsonb_build_object('event_key', lower(p_event_key), 'as_team', p_as_team, 'starts_at', p_starts_at));
end $$;

CREATE FUNCTION public.set_kiosk_location_pick(p_team integer, p_on boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or p_on is null or not public.is_team_admin(p_team) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if public.team_is_read_only(p_team) then
    return jsonb_build_object('ok', false, 'error', 'read_only');
  end if;
  insert into public.team_kiosk_settings as s (team_number, location_pick, updated_at, updated_by)
  values (p_team, p_on, now(), v_uid)
  on conflict (team_number) do update set location_pick = excluded.location_pick, updated_at = now(), updated_by = v_uid;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (v_uid, 'kiosk_location_setting', 'team', p_team::text,
          jsonb_build_object('team_number', p_team, 'location_pick', p_on));
  return jsonb_build_object('ok', true, 'location_pick', p_on);
end $$;

CREATE FUNCTION public.set_kiosk_require_pin(p_team integer, p_on boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if p_on is null or not public.is_team_admin(p_team) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  update public.teams set kiosk_require_pin = p_on where team_number = p_team;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (auth.uid(), 'kiosk_pin_setting', 'team', p_team::text,
          jsonb_build_object('team_number', p_team, 'require_pin', p_on));
  return jsonb_build_object('ok', true, 'require_pin', p_on);
end $$;

CREATE FUNCTION public.set_open_kiosk_settings(p_team integer, p_cutoff time without time zone, p_max_minutes integer, p_policy text, p_window_days smallint[] DEFAULT NULL::smallint[], p_window_from time without time zone DEFAULT NULL::time without time zone, p_window_until time without time zone DEFAULT NULL::time without time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid  uuid := auth.uid();
  v_days smallint[];
begin
  if v_uid is null or not public.is_team_admin(p_team) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if public.team_is_read_only(p_team) then
    return jsonb_build_object('ok', false, 'error', 'read_only');
  end if;
  if p_cutoff is null or p_max_minutes is null or p_max_minutes not between 60 and 960
     or p_policy is null or p_policy not in ('zero', 'count') then
    return jsonb_build_object('ok', false, 'error', 'bad_settings');
  end if;
  if (p_window_from is null) <> (p_window_until is null)
     or (p_window_from is null) <> (p_window_days is null or cardinality(p_window_days) = 0)
     or (p_window_from is not null and p_window_from = p_window_until) then
    return jsonb_build_object('ok', false, 'error', 'bad_window');
  end if;
  if p_window_days is not null and cardinality(p_window_days) > 0 then
    if not (p_window_days <@ array[0,1,2,3,4,5,6]::smallint[]) then
      return jsonb_build_object('ok', false, 'error', 'bad_window');
    end if;
    select array_agg(distinct d order by d) into v_days from unnest(p_window_days) d;
  end if;
  insert into public.team_open_kiosk_settings as s
    (team_number, cutoff_local, max_minutes, forgot_policy, window_days, window_from, window_until, updated_at, updated_by)
  values (p_team, p_cutoff, p_max_minutes, p_policy, v_days, p_window_from, p_window_until, now(), v_uid)
  on conflict (team_number) do update set
    cutoff_local = excluded.cutoff_local, max_minutes = excluded.max_minutes,
    forgot_policy = excluded.forgot_policy, window_days = excluded.window_days,
    window_from = excluded.window_from, window_until = excluded.window_until,
    updated_at = now(), updated_by = v_uid;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (v_uid, 'open_kiosk_settings', 'team', p_team::text,
          jsonb_build_object('team_number', p_team, 'cutoff_local', p_cutoff, 'max_minutes', p_max_minutes,
                             'forgot_policy', p_policy, 'window_days', v_days,
                             'window_from', p_window_from, 'window_until', p_window_until));
  return jsonb_build_object('ok', true);
end $$;

CREATE FUNCTION public.set_part_request_project_snapshot() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if NEW.project_id is not null
     and (TG_OP = 'INSERT' or NEW.project_id is distinct from OLD.project_id) then
    select title into NEW.project_name_snapshot from public.projects where id = NEW.project_id;
  end if;
  return NEW;
end;
$$;

CREATE FUNCTION public.set_setup_checklist_dismissed(p_team integer, p_dismissed boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not public.is_team_admin(p_team) then
    raise exception 'AUTON_SETUP: only the team admin' using errcode = '42501';
  end if;
  insert into public.team_setup_state (team_number, checklist_dismissed_at, dismissed_by, updated_at)
  values (p_team,
          case when p_dismissed then now() end,
          case when p_dismissed then (select auth.uid()) end,
          now())
  on conflict (team_number) do update
    set checklist_dismissed_at = excluded.checklist_dismissed_at,
        dismissed_by = excluded.dismissed_by,
        updated_at = now();
end $$;

CREATE FUNCTION public.set_team_features(p_team integer, p_changes jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_old text[];
  v_new text[];
  v_changed jsonb := '[]'::jsonb;
  k text;
  v jsonb;
begin
  if not public.is_team_admin(p_team) then
    return jsonb_build_object('ok', false, 'error', 'not_admin');
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then
    return jsonb_build_object('ok', false, 'error', 'unknown_module');
  end if;
  for k, v in select * from jsonb_each(p_changes) loop
    if k <> all (public.team_feature_keys()) or jsonb_typeof(v) <> 'boolean' then
      return jsonb_build_object('ok', false, 'error', 'unknown_module');
    end if;
  end loop;

  insert into public.team_modules (team_number) values (p_team) on conflict (team_number) do nothing;
  select off into v_old from public.team_modules where team_number = p_team for update;
  v_new := v_old;
  for k, v in select * from jsonb_each(p_changes) loop
    if (v = 'true'::jsonb) and k = any (v_new) then
      v_new := array_remove(v_new, k);
      v_changed := v_changed || jsonb_build_object('key', k, 'on', true);
    elsif (v = 'false'::jsonb) and not (k = any (v_new)) then
      v_new := v_new || k;
      v_changed := v_changed || jsonb_build_object('key', k, 'on', false);
    end if;
  end loop;
  v_new := coalesce((select array_agg(distinct x order by x) from unnest(v_new) x), '{}'::text[]);

  if jsonb_array_length(v_changed) > 0 then
    update public.team_modules set off = v_new, updated_at = now(), updated_by = (select auth.uid())
     where team_number = p_team;
    insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
    select (select auth.uid()), 'team_module_change', 'team', p_team::text,
           jsonb_build_object('module', c->>'key', 'on', (c->>'on')::boolean)
      from jsonb_array_elements(v_changed) c;
    if not public.team_module_on_raw(p_team, 'hours') then
      perform public.kiosk_end(ks.id, (select auth.uid()), 'stopped')
         from public.kiosk_sessions ks where ks.team_number = p_team and ks.ended_at is null;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'off', to_jsonb(v_new), 'changed', v_changed);
end $$;

CREATE FUNCTION public.set_team_module(p_team integer, p_module text, p_on boolean) RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case when p_module is null or p_on is null
              then jsonb_build_object('ok', false, 'error', 'unknown_module')
              else public.set_team_features(p_team, jsonb_build_object(p_module, p_on)) end
$$;

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  new.updated_at := now();
  return new;
end $$;

CREATE FUNCTION public.shop_day_bounds(p_team integer, p_at timestamp with time zone, OUT starts_at timestamp with time zone, OUT ends_at timestamp with time zone) RETURNS record
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  s       record;
  v_local timestamp;
  v_end   timestamp;
begin
  select * into s from public.open_kiosk_settings_of(p_team);
  v_local := p_at at time zone s.tz;
  v_end := date_trunc('day', v_local) + s.cutoff_local;
  if v_local >= v_end then
    v_end := v_end + interval '1 day';
  end if;
  starts_at := (v_end - interval '1 day') at time zone s.tz;
  ends_at := v_end at time zone s.tz;
end $$;

CREATE FUNCTION public.signin_flag_phone_close() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if old.clock_out_at is null and new.clock_out_at is not null and new.clock_out_source = 'self'
     and exists (select 1 from public.meetings m where m.id = new.meeting_id and m.kind = 'open') then
    new.needs_review := true;
  end if;
  return new;
end $$;

CREATE FUNCTION public.signin_location_fill() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_name text;
begin
  if tg_op = 'UPDATE' and new.location_id is not distinct from old.location_id then
    return new;
  end if;
  if new.location_id is null then
    if tg_op = 'UPDATE' then
      new.location_name := old.location_name;
    end if;
    return new;
  end if;
  select l.name into v_name
    from public.team_locations l
    join public.meetings m on m.team_number = l.team_number
   where l.id = new.location_id and m.id = new.meeting_id;
  if not found then
    raise exception 'AUTON_LOCATIONS: that location is not on this team' using errcode = 'P0001';
  end if;
  new.location_name := v_name;
  return new;
end $$;

CREATE FUNCTION public.signin_open_hours_exclusive() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_team integer;
  v_kind text;
begin
  select m.team_number, m.kind into v_team, v_kind from public.meetings m where m.id = new.meeting_id;
  if new.user_id is null or v_team is null then
    return new;
  end if;
  if exists (select 1 from public.signins s join public.meetings m on m.id = s.meeting_id
              where s.user_id = new.user_id and s.clock_out_at is null and s.id <> new.id
                and m.team_number = v_team and m.id <> new.meeting_id
                and (v_kind = 'open' or m.kind = 'open')) then
    raise exception 'AUTON_OPEN_HOURS: already signed in elsewhere on this team' using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.signin_review_on_fix() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if old.needs_review and new.needs_review
     and (new.clock_in_at is distinct from old.clock_in_at or new.clock_out_at is distinct from old.clock_out_at) then
    new.needs_review := false;
    new.reviewed_at := now();
    new.reviewed_by := coalesce(new.adjusted_by, auth.uid());
  end if;
  return new;
end $$;

CREATE FUNCTION public.student_notices_on_raw(p_team integer, p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select p_team is null or p_user is null
      or public.team_module_on_raw(p_team, 'notifications.students')
      or not exists (select 1 from public.team_members tm
                      where tm.team_number = p_team and tm.user_id = p_user and tm.role = 'student')
$$;

CREATE FUNCTION public.sync_general_membership_on_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_general_id uuid;
begin
  if tg_op = 'DELETE' then
    select id into v_general_id from public.sub_teams where team_number = old.team_number and is_general;
    if v_general_id is not null then
      delete from public.sub_team_members where sub_team_id = v_general_id and user_id = old.user_id;
    end if;
    return old;
  end if;

  if old.role = new.role then
    return new;
  end if;
  select id into v_general_id from public.sub_teams where team_number = new.team_number and is_general;
  if v_general_id is null then
    return new;
  end if;
  if old.role = 'pending_mentor' and new.role <> 'pending_mentor' then
    insert into public.sub_team_members (sub_team_id, user_id, team_number)
    values (v_general_id, new.user_id, new.team_number)
    on conflict (sub_team_id, user_id) do nothing;
  elsif old.role <> 'pending_mentor' and new.role = 'pending_mentor' then
    delete from public.sub_team_members where sub_team_id = v_general_id and user_id = new.user_id;
  end if;
  return new;
end $$;

CREATE FUNCTION public.team_any_on(p_team integer, p_keys text[]) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case
    when p_team is null then true
    when not public.module_caller_ok(p_team) then null
    else public.team_any_on_raw(p_team, p_keys)
  end
$$;

CREATE FUNCTION public.team_any_on_raw(p_team integer, p_keys text[]) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select p_team is null or exists (select 1 from unnest(p_keys) k where public.team_module_on_raw(p_team, k))
$$;

CREATE FUNCTION public.team_auditor_count(p_team integer) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case when public.is_team_member(p_team) or public.is_team_auditor(p_team)
              then (select count(*)::int from public.team_auditors where team_number = p_team)
         end
$$;

CREATE FUNCTION public.team_cascade_edges() RETURNS TABLE(child text, parent text, fkcol text, pkcol text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select ch.relname::text collate "default", pa.relname::text collate "default",
         ac.attname::text collate "default", ap.attname::text collate "default"
    from pg_catalog.pg_constraint k
    join pg_catalog.pg_class ch on ch.oid = k.conrelid
    join pg_catalog.pg_class pa on pa.oid = k.confrelid
    join pg_catalog.pg_attribute ac on ac.attrelid = k.conrelid and ac.attnum = k.conkey[1]
    join pg_catalog.pg_attribute ap on ap.attrelid = k.confrelid and ap.attnum = k.confkey[1]
   where k.contype = 'f' and k.confdeltype = 'c'
     and ch.relnamespace = 'public'::regnamespace and pa.relnamespace = 'public'::regnamespace
     and pg_catalog.array_length(k.conkey, 1) = 1
     and k.conrelid <> k.confrelid
$$;

CREATE FUNCTION public.team_export_data(p_team integer) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_tables jsonb := '{}'::jsonb;
  v_rows   jsonb;
  t        record;
  v_omit   text[] := array['token', 'review_token', 'unsubscribe_token', 'ip', 'redeemed_ip', 'reviewer_ip',
                                   'token_hash', 'exit_failures', 'exit_locked_until'];
begin
  if nullif(current_setting('request.jwt.claims', true), '') is not null
     and auth.role() <> 'service_role' then
    raise exception 'team_export_data is server-only' using errcode = '42501';
  end if;
  for t in select o.table_name, o.filter from public.team_owned_tables(p_team) o
            where o.table_name not in ('claim_tokens', 'contract_notices', 'team_exports')
            order by 1 loop
    execute pg_catalog.format(
      'select coalesce(jsonb_agg(to_jsonb(x) - $1), ''[]''::jsonb) from public.%I x where %s',
      t.table_name, t.filter) using v_omit into v_rows;
    v_tables := v_tables || jsonb_build_object(t.table_name, v_rows);
  end loop;
  return jsonb_build_object(
    'team_number', p_team,
    'exported_at', now(),
    'team', (select to_jsonb(tm) from public.teams tm where tm.team_number = p_team),
    'people', coalesce((select jsonb_agg(jsonb_build_object(
                         'user_id', p.id, 'display_name', p.display_name, 'first_name', p.first_name,
                         'last_name', p.last_name, 'username', p.username) order by p.display_name)
                          from public.profiles p
                          join public.team_members m on m.user_id = p.id
                         where m.team_number = p_team), '[]'::jsonb),
    'tables', v_tables);
end $_$;

CREATE FUNCTION public.team_feature_keys() RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select array[
    'chat', 'chat.channels', 'chat.team_leads', 'chat.mentors', 'chat.polls', 'chat.announcements',
    'chat.announcement_emails',
    'scouting', 'scouting.scout', 'scouting.pick_board', 'scouting.match_day', 'scouting.pit_scout',
    'scouting.pit_data', 'scouting.scouting_data', 'scouting.team_lookup', 'scouting.leaderboard',
    'scouting.assignments', 'scouting.match_form',
    'parents', 'parents.emails',
    'hours', 'build_log', 'projects', 'budget', 'files', 'inventory', 'ideas', 'rsvps',
    'notifications.students']::text[]
$$;

CREATE FUNCTION public.team_file_features(p_context text) RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select case
    when p_context in ('general', 'team', 'files') then array['files']
    when p_context = 'projects' then array['projects']
    when p_context = 'ideas' then array['ideas']
    when p_context in ('budget_funding', 'budget_expenses') then array['budget']
    when p_context in ('pit_scouting', 'our_robot') then array['scouting.pit_scout', 'scouting.pit_data']
    else null end
$$;

CREATE FUNCTION public.team_file_on_raw(p_team integer, p_context text, p_context_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case
    when p_context = 'chat' then coalesce((select public.team_module_on_raw(c.team_number, public.channel_feature(c.channel_type::text))
                                             from public.channels c where c.id = p_context_id and c.team_number = p_team), true)
    when public.team_file_features(p_context) is null then true
    else public.team_any_on_raw(p_team, public.team_file_features(p_context)) end
$$;

CREATE FUNCTION public.team_has_rows(p_table text, p_team integer) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v boolean;
begin
  execute pg_catalog.format('select exists (select 1 from public.%I where team_number = $1)', p_table)
    using p_team into v;
  return v;
end $_$;

CREATE FUNCTION public.team_is_read_only(p_team integer) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.teams where team_number = p_team and status = 'orphaned'::public.team_status)
$$;

CREATE FUNCTION public.team_locations_limit() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.archived_at is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.archived_at is null then
    return new;
  end if;
  perform 1 from public.teams t where t.team_number = new.team_number for update;
  if (select count(*) from public.team_locations l
       where l.team_number = new.team_number and l.archived_at is null and l.id <> new.id) >= 30 then
    raise exception 'AUTON_LOCATIONS: a team can have at most 30 locations' using errcode = 'P0001';
  end if;
  return new;
end $$;

CREATE FUNCTION public.team_member_role_model_perms() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if new.role in ('team_admin', 'mentor') then
    new.perm_manage_schedule := true;
    new.perm_manage_projects_scouting := true;
    new.perm_manage_roster := true;
    new.perm_budget := true;
    new.perm_message_parents := true;
  elsif new.role = 'pending_mentor' or (new.role = 'student' and not new.is_student_lead) then
    new.perm_manage_schedule := false;
    new.perm_manage_projects_scouting := false;
    new.perm_manage_roster := false;
    new.perm_budget := false;
    new.perm_message_parents := false;
  end if;
  return new;
end $$;

CREATE FUNCTION public.team_module_on(p_team integer, p_module text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case
    when p_team is null then true
    when not public.module_caller_ok(p_team) then null
    else public.team_module_on_raw(p_team, p_module)
  end
$$;

CREATE FUNCTION public.team_module_on_raw(p_team integer, p_module text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select p_team is null or not exists (
    select 1 from public.team_modules m
     where m.team_number = p_team
       and (p_module = any (m.off) or split_part(p_module, '.', 1) = any (m.off)))
$$;

CREATE FUNCTION public.team_of_row(p_table text, p_row jsonb, p_depth integer DEFAULT 0) RETURNS integer
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  e        record;
  v_parent jsonb;
  v_team   integer;
begin
  if p_row ? 'team_number' then
    return nullif(p_row ->> 'team_number', '')::integer;
  end if;
  if p_depth >= 5 then
    return null;
  end if;
  for e in select x.*, pg_catalog.format_type(a.atttypid, a.atttypmod) pktype
             from public.team_cascade_edges() x
             join pg_catalog.pg_attribute a on a.attrelid = ('public.' || quote_ident(x.parent))::regclass and a.attname = x.pkcol
            where x.child = p_table loop
    if p_row ->> e.fkcol is null then
      continue;
    end if;
    execute pg_catalog.format('select to_jsonb(x) from public.%I x where x.%I = $1::%s limit 1', e.parent, e.pkcol, e.pktype)
      into v_parent using p_row ->> e.fkcol;
    if v_parent is not null then
      v_team := public.team_of_row(e.parent, v_parent, p_depth + 1);
      if v_team is not null then
        return v_team;
      end if;
    end if;
  end loop;
  return null;
end $_$;

CREATE FUNCTION public.team_owned_tables(p_team integer) RETURNS TABLE(table_name text, filter text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with recursive
  edges as (
    select ch.relname::text collate "default" as child, pa.relname::text collate "default" as parent,
           ac.attname::text collate "default" as fkcol, ap.attname::text collate "default" as pkcol
      from pg_catalog.pg_constraint k
      join pg_catalog.pg_class ch on ch.oid = k.conrelid
      join pg_catalog.pg_class pa on pa.oid = k.confrelid
      join pg_catalog.pg_attribute ac on ac.attrelid = k.conrelid and ac.attnum = k.conkey[1]
      join pg_catalog.pg_attribute ap on ap.attrelid = k.confrelid and ap.attnum = k.confkey[1]
     where k.contype = 'f' and k.confdeltype = 'c'
       and ch.relnamespace = 'public'::regnamespace and pa.relnamespace = 'public'::regnamespace
       and pg_catalog.array_length(k.conkey, 1) = 1
       and k.conrelid <> k.confrelid
  ),
  roots as (
    select c.table_name::text as tbl
      from information_schema.columns c
      join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name
     where c.table_schema = 'public' and b.table_type = 'BASE TABLE' and c.column_name = 'team_number'
       and c.table_name::text <> all (public.team_wipe_excluded_tables())
  ),
  walk (tbl, filter, depth, path) as (
    select r.tbl, pg_catalog.format('team_number = %s', p_team), 0, array[r.tbl] from roots r
    union all
    select e.child,
           pg_catalog.format('%I in (select %I from public.%I where %s)', e.fkcol, e.pkcol, e.parent, w.filter),
           w.depth + 1, w.path || e.child
      from walk w join edges e on e.parent = w.tbl
     where w.depth < 6
       and e.child <> all (w.path)
       and e.child not in (select tbl from roots)
       and e.child <> all (public.team_wipe_excluded_tables() || array['profiles'])
  )
  select tbl, pg_catalog.string_agg(distinct '(' || filter || ')', ' or ')
    from walk group by tbl
$$;

CREATE FUNCTION public.team_storage_objects(p_team integer) RETURNS TABLE(bucket_id text, object_name text, size_bytes bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select o.bucket_id, o.name, (o.metadata ->> 'size')::bigint
    from storage.objects o
   where o.bucket_id in ('team-files', 'team-exports', 'post-media')
     and pg_catalog.split_part(o.name, '/', 1) = p_team::text
  union
  select o.bucket_id, o.name, (o.metadata ->> 'size')::bigint
    from storage.objects o
   where o.bucket_id = 'post-media'
     and exists (select 1 from public.build_log_entries e
                  where e.team_number = p_team
                    and jsonb_typeof(e.media) = 'array'
                    and e.media @> to_jsonb(o.name))
$$;

CREATE FUNCTION public.team_unconfirmed_signups(p_team integer) RETURNS TABLE(user_id uuid, first_name text, last_name text, display_name text, email text, role text, signed_up_at timestamp with time zone, code_status text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select u.id, p.first_name, p.last_name, p.display_name, u.email::text,
         case when s.role = 'pending_mentor'::public.team_role then 'mentor' else 'student' end,
         u.created_at,
         case when u.raw_app_meta_data -> 'email_delivery' ->> 'to_hash'
                   = encode(sha256(convert_to(lower(btrim(u.email)), 'UTF8')), 'hex')
              then coalesce(u.raw_app_meta_data -> 'email_delivery' ->> 'status', 'sent')
              else 'sent' end
    from public.signup_memberships s
    join auth.users u on u.id = s.user_id
    left join public.profiles p on p.id = s.user_id
   where s.team_number = p_team
     and public.is_team_adult(p_team)
     and u.email_confirmed_at is null
     and u.deleted_at is null
   order by u.created_at desc
   limit 200;
$$;

CREATE FUNCTION public.team_wipe_excluded_tables() RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select array['teams', 'ai_team_overviews', 'follows', 'saved_teams', 'membership_history']::text[]
$$;

CREATE FUNCTION public.team_wipe_in_progress(p_team integer) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select coalesce(current_setting('auton.team_wipe', true), '') = p_team::text
     and (nullif(current_setting('request.jwt.claims', true), '') is null
          or auth.role() = 'service_role')
$$;

CREATE FUNCTION public.teams_timezone_from_location() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare v text;
begin
  v := public.timezone_for_location(new.country, new.state_prov, new.city);
  if v is not null then new.timezone := v; end if;
  return new;
end $$;

CREATE FUNCTION public.timezone_for_location(p_country text, p_state text, p_city text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
declare
  c text := public.tz_key(p_country);
  s text := public.tz_key(p_state);
  t text := public.tz_key(p_city);
begin
  if c in ('usa', 'us', 'unitedstates', 'unitedstatesofamerica') then
    if s in ('florida', 'fl') and t in ('baker', 'cantonment', 'fortwaltonbeach', 'milton', 'niceville', 'panamacity',
        'rosemarybeach', 'pensacola', 'destin', 'crestview', 'navarre', 'gulfbreeze', 'defuniaksprings', 'chipley', 'marianna') then
      return 'America/Chicago'; end if;
    if s in ('indiana', 'in') and t in ('crownpoint', 'hammond', 'highland', 'laporte', 'michigancity', 'munster', 'portage',
        'valparaiso', 'gary', 'merrillville', 'schererville', 'dyer', 'hobart', 'chesterton', 'lowell', 'evansville',
        'newburgh', 'mountvernon', 'boonville', 'rockport', 'tellcity') then
      return 'America/Chicago'; end if;
    if s in ('kentucky', 'ky') and t in ('murray', 'paducah', 'bowlinggreen', 'owensboro', 'hopkinsville', 'henderson',
        'madisonville', 'mayfield', 'glasgow') then
      return 'America/Chicago'; end if;
    if s in ('tennessee', 'tn') and t in ('clinton', 'greeneville', 'johnsoncity', 'kingsport', 'knoxville', 'maryville',
        'oakridge', 'chattanooga', 'cleveland', 'bristol', 'morristown', 'athens', 'farragut', 'alcoa', 'lenoircity',
        'sevierville', 'elizabethton', 'collegedale', 'ooltewah', 'signalmountain') then
      return 'America/New_York'; end if;
    if s in ('texas', 'tx') and t in ('elpaso', 'canutillo', 'socorro', 'horizoncity', 'anthony', 'clint', 'sanelizario', 'fabens', 'vanhorn') then
      return 'America/Denver'; end if;
    if s in ('idaho', 'id') and t in ('bonnersferry', 'lewiston', 'coeurdalene', 'moscow', 'sandpoint', 'postfalls', 'hayden',
        'rathdrum', 'grangeville', 'orofino') then
      return 'America/Los_Angeles'; end if;
    if s in ('kansas', 'ks') and t in ('goodland', 'sharoncenter', 'tribune', 'syracuse') then
      return 'America/Denver'; end if;
    if s in ('nebraska', 'ne') and t in ('scottsbluff', 'gering', 'sidney', 'alliance', 'chadron', 'kimball', 'ogallala') then
      return 'America/Denver'; end if;
    if s in ('northdakota', 'nd') and t in ('dickinson', 'bowman', 'beach', 'mott', 'hettinger') then
      return 'America/Denver'; end if;
    if s in ('southdakota', 'sd') and t in ('rapidcity', 'spearfish', 'sturgis', 'hotsprings', 'custer', 'bellefourche',
        'lead', 'deadwood', 'boxelder') then
      return 'America/Denver'; end if;
    if s in ('oregon', 'or') and t in ('ontario', 'nyssa', 'vale') then
      return 'America/Boise'; end if;
    if s in ('michigan', 'mi') and t in ('menominee', 'ironmountain', 'ironriver', 'ironwood', 'crystalfalls', 'kingsford',
        'norway', 'felch', 'carney', 'bessemer', 'wakefield', 'stambaugh', 'quinnesec', 'powers', 'stephenson', 'daggett') then
      return 'America/Menominee'; end if;
    return case
      when s in ('connecticut', 'ct', 'delaware', 'de', 'districtofcolumbia', 'dc', 'florida', 'fl', 'georgia', 'ga',
                 'maine', 'me', 'maryland', 'md', 'massachusetts', 'ma', 'newhampshire', 'nh', 'newjersey', 'nj',
                 'newyork', 'ny', 'northcarolina', 'nc', 'ohio', 'oh', 'pennsylvania', 'pa', 'rhodeisland', 'ri',
                 'southcarolina', 'sc', 'vermont', 'vt', 'virginia', 'va', 'westvirginia', 'wv', 'kentucky', 'ky')
        then 'America/New_York'
      when s in ('michigan', 'mi') then 'America/Detroit'
      when s in ('indiana', 'in') then 'America/Indiana/Indianapolis'
      when s in ('alabama', 'al', 'arkansas', 'ar', 'illinois', 'il', 'iowa', 'ia', 'kansas', 'ks', 'louisiana', 'la',
                 'minnesota', 'mn', 'mississippi', 'ms', 'missouri', 'mo', 'nebraska', 'ne', 'northdakota', 'nd',
                 'oklahoma', 'ok', 'southdakota', 'sd', 'tennessee', 'tn', 'texas', 'tx', 'wisconsin', 'wi')
        then 'America/Chicago'
      when s in ('colorado', 'co', 'montana', 'mt', 'newmexico', 'nm', 'utah', 'ut', 'wyoming', 'wy') then 'America/Denver'
      when s in ('idaho', 'id') then 'America/Boise'
      when s in ('arizona', 'az') then 'America/Phoenix'
      when s in ('california', 'ca', 'nevada', 'nv', 'oregon', 'or', 'washington', 'wa') then 'America/Los_Angeles'
      when s in ('alaska', 'ak') then 'America/Anchorage'
      when s in ('hawaii', 'hi') then 'Pacific/Honolulu'
      when s in ('puertorico', 'pr') then 'America/Puerto_Rico'
      when s in ('guam', 'gu') then 'Pacific/Guam'
      when s in ('virginislands', 'usvirginislands', 'vi') then 'America/St_Thomas'
      else null end;
  end if;

  if c = 'canada' then
    if s in ('ontario', 'on') and t in ('kenora', 'dryden', 'siouxlookout', 'redlake', 'fortfrances', 'rainyriver') then
      return 'America/Winnipeg'; end if;
    if s in ('britishcolumbia', 'bc') and t in ('cranbrook', 'fernie', 'golden', 'invermere', 'kimberley', 'sparwood') then
      return 'America/Edmonton'; end if;
    if s in ('britishcolumbia', 'bc') and t in ('dawsoncreek', 'fortstjohn') then return 'America/Dawson_Creek'; end if;
    if s in ('saskatchewan', 'sk') and t = 'lloydminster' then return 'America/Edmonton'; end if;
    return case
      when s in ('ontario', 'on', 'quebec', 'qc') then 'America/Toronto'
      when s in ('britishcolumbia', 'bc') then 'America/Vancouver'
      when s in ('alberta', 'ab') then 'America/Edmonton'
      when s in ('saskatchewan', 'sk') then 'America/Regina'
      when s in ('manitoba', 'mb') then 'America/Winnipeg'
      when s in ('novascotia', 'ns', 'princeedwardisland', 'pe', 'pei') then 'America/Halifax'
      when s in ('newbrunswick', 'nb') then 'America/Moncton'
      when s in ('newfoundlandandlabrador', 'newfoundland', 'nl') then 'America/St_Johns'
      when s in ('yukon', 'yt') then 'America/Whitehorse'
      when s in ('northwestterritories', 'nt') then 'America/Yellowknife'
      when s in ('nunavut', 'nu') then 'America/Iqaluit'
      else null end;
  end if;

  if c = 'mexico' then
    if s = 'chihuahua' and t in ('juarez', 'ciudadjuarez') then return 'America/Denver'; end if;
    if s = 'tamaulipas' and t in ('nuevolaredo', 'reynosa', 'matamoros') then return 'America/Matamoros'; end if;
    return case
      when s = 'bajacalifornia' then 'America/Tijuana'
      when s in ('bajacaliforniasur', 'sinaloa', 'nayarit') then 'America/Mazatlan'
      when s = 'sonora' then 'America/Hermosillo'
      when s = 'chihuahua' then 'America/Chihuahua'
      when s like 'coahuila%' or s in ('nuevoleon', 'tamaulipas') then 'America/Monterrey'
      when s = 'quintanaroo' then 'America/Cancun'
      else 'America/Mexico_City' end;
  end if;

  if c = 'brazil' then
    return case
      when s = 'amazonas' then 'America/Manaus'
      when s = 'matogrosso' then 'America/Cuiaba'
      when s = 'matogrossodosul' then 'America/Campo_Grande'
      when s in ('para', 'amapa') then 'America/Belem'
      when s in ('ceara', 'riograndedonorte', 'maranhao', 'piaui') then 'America/Fortaleza'
      when s in ('alagoas', 'sergipe') then 'America/Maceio'
      when s = 'bahia' then 'America/Bahia'
      when s in ('paraiba', 'pernambuco') then 'America/Recife'
      when s = 'tocantins' then 'America/Araguaina'
      when s = 'rondonia' then 'America/Porto_Velho'
      when s = 'acre' then 'America/Rio_Branco'
      when s = 'roraima' then 'America/Boa_Vista'
      else 'America/Sao_Paulo' end;
  end if;

  if c = 'australia' then
    return case
      when s in ('victoria', 'vic') then 'Australia/Melbourne'
      when s in ('queensland', 'qld') then 'Australia/Brisbane'
      when s in ('southaustralia', 'sa') then 'Australia/Adelaide'
      when s in ('westernaustralia', 'wa') then 'Australia/Perth'
      when s in ('tasmania', 'tas') then 'Australia/Hobart'
      when s in ('northernterritory', 'nt') then 'Australia/Darwin'
      else 'Australia/Sydney' end;
  end if;

  return case c
    when 'turkiye' then 'Europe/Istanbul' when 'turkey' then 'Europe/Istanbul'
    when 'israel' then 'Asia/Jerusalem'
    when 'china' then 'Asia/Shanghai'
    when 'chinesetaipei' then 'Asia/Taipei' when 'taiwan' then 'Asia/Taipei'
    when 'dominicanrepublic' then 'America/Santo_Domingo'
    when 'india' then 'Asia/Kolkata'
    when 'poland' then 'Europe/Warsaw'
    when 'panama' then 'America/Panama'
    when 'japan' then 'Asia/Tokyo'
    when 'france' then 'Europe/Paris'
    when 'czechrepublic' then 'Europe/Prague' when 'czechia' then 'Europe/Prague'
    when 'southkorea' then 'Asia/Seoul' when 'korea' then 'Asia/Seoul'
    when 'netherlands' then 'Europe/Amsterdam'
    when 'romania' then 'Europe/Bucharest'
    when 'belize' then 'America/Belize'
    when 'vietnam' then 'Asia/Ho_Chi_Minh'
    when 'croatia' then 'Europe/Zagreb'
    when 'azerbaijan' then 'Asia/Baku'
    when 'greece' then 'Europe/Athens'
    when 'colombia' then 'America/Bogota'
    when 'macedonia' then 'Europe/Skopje' when 'northmacedonia' then 'Europe/Skopje'
    when 'malaysia' then 'Asia/Kuala_Lumpur'
    when 'morocco' then 'Africa/Casablanca'
    when 'philippines' then 'Asia/Manila'
    when 'sweden' then 'Europe/Stockholm'
    when 'switzerland' then 'Europe/Zurich'
    when 'bulgaria' then 'Europe/Sofia'
    when 'unitedkingdom' then 'Europe/London'
    when 'germany' then 'Europe/Berlin'
    when 'spain' then 'Europe/Madrid'
    when 'italy' then 'Europe/Rome'
    when 'chile' then 'America/Santiago'
    when 'ecuador' then 'America/Guayaquil'
    when 'paraguay' then 'America/Asuncion'
    when 'singapore' then 'Asia/Singapore'
    when 'southafrica' then 'Africa/Johannesburg'
    else null end;
end $$;

CREATE FUNCTION public.tombstone_user_content() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  update public.board_posts
     set deleted = true, title = '[deleted]', body = null, media = '[]'
   where author_id = old.id;
  update public.board_comments
     set deleted = true, body = null
   where author_id = old.id;
  update public.signins
     set clock_out_at = greatest(now(), clock_in_at + interval '1 second')
   where user_id = old.id
     and clock_out_at is null;
  perform public.kiosk_end(k.id, null, 'stopped')
     from public.kiosk_sessions k
    where k.started_by = old.id and k.ended_at is null;
  return old;
end $$;

CREATE FUNCTION public.transfer_team_admin(p_team integer, p_from uuid, p_to uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not exists (select 1 from public.team_members
                  where team_number = p_team and user_id = p_from and role = 'team_admin') then
    raise exception 'not the team admin' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.team_members
                  where team_number = p_team and user_id = p_to and role = 'mentor') then
    raise exception 'the new team admin must be an approved mentor on this team' using errcode = 'P0001';
  end if;
  update public.team_members
     set role = 'mentor',
         perm_manage_schedule = true, perm_manage_projects_scouting = true,
         perm_manage_roster = true, perm_budget = true, perm_message_parents = true
   where team_number = p_team and user_id = p_from;
  update public.team_members
     set role = 'team_admin', is_backup_admin = false,
         perm_manage_schedule = true, perm_manage_projects_scouting = true,
         perm_manage_roster = true, perm_budget = true, perm_message_parents = true
   where team_number = p_team and user_id = p_to;
end $$;

CREATE FUNCTION public.tz_key(p text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select lower(regexp_replace(regexp_replace(normalize(coalesce(p, ''), NFD), '[̀-ͯ]', '', 'g'), '[^A-Za-z]', '', 'g'));
$$;

CREATE FUNCTION public.unattached_uploads(p_min_age interval) RETURNS TABLE(bucket_id text, object_name text, team_number integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
  select o.bucket_id, o.name,
         case when pg_catalog.split_part(o.name, '/', 1) ~ '^[0-9]{1,6}$'
              then pg_catalog.split_part(o.name, '/', 1)::integer end
    from storage.objects o
   where o.created_at < now() - p_min_age
     and (
       (o.bucket_id = 'post-media'
        and not exists (select 1 from public.build_log_entries e
                         where jsonb_typeof(e.media) = 'array' and e.media @> to_jsonb(o.name))
        and not exists (select 1 from public.board_posts b
                         where jsonb_typeof(b.media) = 'array' and b.media @> to_jsonb(o.name)))
       or
       (o.bucket_id = 'team-files'
        and not exists (select 1 from public.team_files f where f.storage_path = o.name))
     )
$_$;

CREATE FUNCTION public.unsend_is_final() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if old.deleted and not new.deleted and current_user in ('authenticated', 'anon') then
    raise exception 'AUTON_UNSEND_FINAL: an unsent message cannot be restored' using errcode = '42501';
  end if;
  return new;
end $$;

CREATE FUNCTION public.wipe_team_data(p_team integer, p_actor uuid, p_trigger text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_members uuid[];
  v_ids     uuid[] := '{}';
  v_part    uuid[];
  v_counts  jsonb := '{}'::jsonb;
  v_total   bigint := 0;
  v_n       bigint;
  v_objects bigint;
  v_left    text;
  t         record;
begin
  if nullif(current_setting('request.jwt.claims', true), '') is not null
     and auth.role() <> 'service_role' then
    raise exception 'wipe_team_data is server-only' using errcode = '42501';
  end if;
  if p_trigger is null or p_trigger not in ('in_app', 'contract_end', 'support', 'orphaned') then
    raise exception 'unknown wipe trigger %', p_trigger using errcode = '22023';
  end if;
  if not exists (select 1 from public.teams where team_number = p_team) then
    raise exception 'team % not found', p_team using errcode = 'P0002';
  end if;
  if exists (select 1 from public.team_members tm join public.profiles p on p.id = tm.user_id
              where tm.team_number = p_team and p.is_admin) then
    raise exception 'team % has the platform support account as a member; remove that membership first', p_team
      using errcode = '42501';
  end if;
  if p_trigger in ('contract_end', 'orphaned')
     and exists (select 1 from public.teams where team_number = p_team and internal) then
    raise exception 'team % is an internal team; the % job does not wipe it', p_team, p_trigger
      using errcode = '42501';
  end if;

  perform pg_catalog.set_config('auton.team_wipe', p_team::text, true);

  select coalesce(array_agg(user_id), '{}') into v_members
    from public.team_members where team_number = p_team;

  for t in select o.table_name, o.filter from public.team_owned_tables(p_team) o order by 1 loop
    execute pg_catalog.format('select count(*) from public.%I where %s', t.table_name, t.filter) into v_n;
    if v_n > 0 then
      v_counts := v_counts || jsonb_build_object(t.table_name, v_n);
      v_total := v_total + v_n;
    end if;
    if exists (select 1 from information_schema.columns c
                where c.table_schema = 'public' and c.table_name = t.table_name
                  and c.column_name = 'id' and c.data_type = 'uuid') then
      execute pg_catalog.format('select array_agg(id) from public.%I where %s', t.table_name, t.filter) into v_part;
      v_ids := v_ids || coalesce(v_part, '{}');
    end if;
  end loop;

  insert into public.pending_storage_deletions (bucket_id, object_name, for_team)
  select s.bucket_id, s.object_name, p_team from public.team_storage_objects(p_team) s
  on conflict (bucket_id, object_name) do update set for_team = excluded.for_team;
  select count(*) into v_objects from public.pending_storage_deletions where for_team = p_team;

  delete from public.invite_link_attempts a
   using public.invite_links l
   where l.team_number = p_team and a.token = l.token;
  get diagnostics v_n = row_count;
  if v_n > 0 then v_counts := v_counts || jsonb_build_object('invite_link_attempts', v_n); v_total := v_total + v_n; end if;
  delete from public.reports where content_id = any (v_ids);
  get diagnostics v_n = row_count;
  if v_n > 0 then v_counts := v_counts || jsonb_build_object('reports', v_n); v_total := v_total + v_n; end if;
  delete from public.moderation_results where content_id = any (v_ids);
  get diagnostics v_n = row_count;
  if v_n > 0 then v_counts := v_counts || jsonb_build_object('moderation_results', v_n); v_total := v_total + v_n; end if;

  for t in select c.table_name::text as tbl
             from information_schema.columns c
             join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name
            where c.table_schema = 'public' and b.table_type = 'BASE TABLE' and c.column_name = 'team_number'
              and c.table_name::text <> all (public.team_wipe_excluded_tables() || array['team_members', 'notifications'])
            order by 1 loop
    execute pg_catalog.format('delete from public.%I where team_number = $1', t.tbl) using p_team;
  end loop;
  delete from public.team_members where team_number = p_team;
  delete from public.notifications where team_number = p_team or user_id = any (v_members);

  update public.teams
     set status = 'unclaimed', orphaned_at = null, bio = null, socials = '{}'::jsonb,
         logo_url = null, links = '[]'::jsonb, build_log_public = false,
         timezone = 'America/New_York', contract_end_date = null,
         kiosk_require_pin = false
   where team_number = p_team;

  for t in select c.table_name::text as tbl
             from information_schema.columns c
             join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name
            where c.table_schema = 'public' and b.table_type = 'BASE TABLE' and c.column_name = 'team_number'
              and c.table_name::text <> all (public.team_wipe_excluded_tables()) loop
    if public.team_has_rows(t.tbl, p_team) then
      v_left := concat_ws(', ', v_left, t.tbl);
    end if;
  end loop;
  if v_left is not null then
    raise exception 'wipe of team % left rows in: %', p_team, v_left;
  end if;

  insert into public.audit_log (actor_id, action, subject_type, subject_id, detail)
  values (p_actor, 'team_data_wiped', 'team', p_team::text,
          jsonb_build_object('trigger', p_trigger, 'rows', v_total, 'tables', v_counts,
                             'members', pg_catalog.cardinality(v_members), 'storage_objects', v_objects));

  perform pg_catalog.set_config('auton.team_wipe', '', true);
  return jsonb_build_object('rows', v_total, 'tables', v_counts,
                            'members', pg_catalog.cardinality(v_members), 'storage_objects', v_objects);
end $_$;

CREATE TABLE public.account_deletion_schedule (
    user_id uuid NOT NULL,
    reason text NOT NULL,
    teamless_since timestamp with time zone DEFAULT now() NOT NULL,
    delete_after timestamp with time zone DEFAULT (now() + '30 days'::interval) NOT NULL,
    notice_sent_at timestamp with time zone,
    reminder_sent_at timestamp with time zone,
    CONSTRAINT account_deletion_schedule_reason_check CHECK ((reason = ANY (ARRAY['removed'::text, 'left'::text, 'team_wiped'::text, 'claim_declined'::text])))
);

CREATE TABLE public.ai_overview_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    anthropic_batch_id text NOT NULL,
    model text NOT NULL,
    season integer,
    request_count integer NOT NULL,
    status text DEFAULT 'submitted'::text NOT NULL,
    succeeded integer,
    errored integer,
    stored integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    collected_at timestamp with time zone,
    CONSTRAINT ai_overview_batches_anthropic_batch_id_check CHECK ((anthropic_batch_id ~ '^[A-Za-z0-9_-]{1,128}$'::text)),
    CONSTRAINT ai_overview_batches_model_check CHECK ((length(model) <= 64)),
    CONSTRAINT ai_overview_batches_request_count_check CHECK ((request_count >= 0)),
    CONSTRAINT ai_overview_batches_status_check CHECK ((status = ANY (ARRAY['submitted'::text, 'collected'::text, 'failed'::text])))
);

CREATE TABLE public.ai_overview_requests (
    id bigint NOT NULL,
    team_number integer NOT NULL,
    target_team integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE public.ai_overview_requests ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.ai_overview_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.ai_summaries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    target_team integer NOT NULL,
    season integer NOT NULL,
    event_key text,
    content text NOT NULL,
    generated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.ai_team_overviews (
    team_number integer NOT NULL,
    content text NOT NULL,
    generated_at timestamp with time zone DEFAULT now() NOT NULL,
    season integer DEFAULT (EXTRACT(year FROM now()))::integer NOT NULL,
    model text,
    expires_at timestamp with time zone DEFAULT (now() + '35 days'::interval) NOT NULL,
    CONSTRAINT ai_team_overviews_model_len CHECK (((model IS NULL) OR (length(model) <= 64)))
);

CREATE TABLE public.announcement_dismissals (
    announcement_id uuid NOT NULL,
    user_id uuid NOT NULL,
    dismissed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.announcements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    author_id uuid,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT announcements_body_len CHECK ((length(body) <= 2000))
);

CREATE TABLE public.api_cache (
    cache_key text NOT NULL,
    payload jsonb NOT NULL,
    etag text,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.attendance_pins (
    user_id uuid NOT NULL,
    pin_hash text NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.audit_log (
    id bigint NOT NULL,
    actor_id uuid,
    action text NOT NULL,
    subject_type text NOT NULL,
    subject_id text NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE public.audit_log ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.auditor_invite_attempts (
    user_id uuid NOT NULL,
    window_start timestamp with time zone DEFAULT now() NOT NULL,
    failures integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.blocks_mutes (
    user_id uuid NOT NULL,
    target_user_id uuid NOT NULL,
    kind text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT blocks_mutes_kind_check CHECK ((kind = ANY (ARRAY['block'::text, 'mute'::text])))
);

CREATE TABLE public.board_comment_votes (
    comment_id uuid NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    value integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT board_comment_votes_value_check CHECK ((value = ANY (ARRAY[1, '-1'::integer])))
);

CREATE TABLE public.board_comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    author_id uuid,
    body text,
    deleted boolean DEFAULT false NOT NULL,
    mod_status public.mod_status DEFAULT 'pending'::public.mod_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    parent_id uuid,
    reply_count integer DEFAULT 0 NOT NULL,
    upvote_count integer DEFAULT 0 NOT NULL,
    downvote_count integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.board_posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    author_id uuid,
    title text NOT NULL,
    body text,
    media jsonb DEFAULT '[]'::jsonb NOT NULL,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    deleted boolean DEFAULT false NOT NULL,
    mod_status public.mod_status DEFAULT 'pending'::public.mod_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    vote_count integer DEFAULT 0 NOT NULL,
    comment_count integer DEFAULT 0 NOT NULL,
    upvote_count integer DEFAULT 0 NOT NULL,
    downvote_count integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.budget_categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    name text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT budget_categories_name_check CHECK ((TRIM(BOTH FROM name) <> ''::text)),
    CONSTRAINT budget_categories_name_len CHECK ((length(name) <= 100))
);

CREATE TABLE public.budget_expenses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    category_id uuid,
    amount numeric(10,2) NOT NULL,
    note text,
    receipt_url text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT budget_expenses_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT budget_expenses_note_len CHECK ((length(note) <= 2000))
);

CREATE TABLE public.budget_funding (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    amount numeric(10,2) NOT NULL,
    note text,
    receipt_url text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    category_id uuid,
    CONSTRAINT budget_funding_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT budget_funding_note_len CHECK ((length(note) <= 2000))
);

CREATE TABLE public.budget_funding_categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    name text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT budget_funding_categories_name_check CHECK ((TRIM(BOTH FROM name) <> ''::text)),
    CONSTRAINT budget_funding_categories_name_len CHECK ((length(name) <= 100))
);

CREATE TABLE public.build_log_comment_votes (
    comment_id uuid NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    value integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT build_log_comment_votes_value_check CHECK ((value = ANY (ARRAY[1, '-1'::integer])))
);

CREATE TABLE public.build_log_comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entry_id uuid NOT NULL,
    author_id uuid,
    body text NOT NULL,
    mod_status text DEFAULT 'pending'::text NOT NULL,
    deleted boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    parent_id uuid,
    reply_count integer DEFAULT 0 NOT NULL,
    upvote_count integer DEFAULT 0 NOT NULL,
    downvote_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT build_log_comments_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 2000))),
    CONSTRAINT build_log_comments_mod_status_check CHECK ((mod_status = ANY (ARRAY['pending'::text, 'approved'::text, 'removed'::text])))
);

CREATE TABLE public.build_log_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    author_id uuid,
    title text NOT NULL,
    body text,
    media jsonb DEFAULT '[]'::jsonb NOT NULL,
    subsystem_tags text[] DEFAULT '{}'::text[] NOT NULL,
    mod_status public.mod_status DEFAULT 'pending'::public.mod_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    like_count integer DEFAULT 0 NOT NULL,
    comment_count integer DEFAULT 0 NOT NULL,
    meeting_id uuid,
    meeting_name_snapshot text,
    sub_team_id uuid,
    sub_team_name_snapshot text,
    project_ids uuid[],
    project_name_snapshots text[],
    CONSTRAINT build_log_entries_body_len CHECK ((length(body) <= 10000)),
    CONSTRAINT build_log_entries_title_len CHECK ((length(title) <= 200))
);

CREATE TABLE public.build_log_likes (
    entry_id uuid NOT NULL,
    user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL
);

CREATE TABLE public.channel_members (
    channel_id uuid NOT NULL,
    user_id uuid NOT NULL,
    added_by uuid,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    permission public.channel_permission DEFAULT 'messaging'::public.channel_permission NOT NULL
);

CREATE TABLE public.channels (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    name text DEFAULT 'team'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    mod_flagged boolean DEFAULT false NOT NULL,
    auto_join boolean DEFAULT false NOT NULL,
    channel_type public.channel_type DEFAULT 'standard'::public.channel_type NOT NULL,
    created_by uuid DEFAULT auth.uid(),
    CONSTRAINT channels_name_len CHECK ((length(name) <= 100))
);

CREATE TABLE public.checkin_sends (
    user_id uuid NOT NULL,
    week_start date NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.checkin_tokens (
    user_id uuid NOT NULL,
    token text DEFAULT (replace((gen_random_uuid())::text, '-'::text, ''::text) || replace((gen_random_uuid())::text, '-'::text, ''::text)) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT checkin_tokens_token_check CHECK ((token ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.client_errors (
    id bigint NOT NULL,
    fingerprint text NOT NULL,
    error_type text NOT NULL,
    message text NOT NULL,
    frames text DEFAULT ''::text NOT NULL,
    route text DEFAULT ''::text NOT NULL,
    build text DEFAULT ''::text NOT NULL,
    browser text DEFAULT ''::text NOT NULL,
    os text DEFAULT ''::text NOT NULL,
    count integer DEFAULT 1 NOT NULL,
    first_seen timestamp with time zone DEFAULT now() NOT NULL,
    last_seen timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT client_errors_browser_len CHECK ((char_length(browser) <= 40)),
    CONSTRAINT client_errors_build_len CHECK ((char_length(build) <= 40)),
    CONSTRAINT client_errors_fingerprint_len CHECK ((char_length(fingerprint) = 64)),
    CONSTRAINT client_errors_frames_len CHECK ((char_length(frames) <= 1200)),
    CONSTRAINT client_errors_message_len CHECK ((char_length(message) <= 300)),
    CONSTRAINT client_errors_os_len CHECK ((char_length(os) <= 40)),
    CONSTRAINT client_errors_route_len CHECK ((char_length(route) <= 120)),
    CONSTRAINT client_errors_type_len CHECK (((char_length(error_type) >= 1) AND (char_length(error_type) <= 80)))
);

ALTER TABLE public.client_errors ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.client_errors_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.clock_in_attempts (
    user_id uuid NOT NULL,
    window_start timestamp with time zone DEFAULT now() NOT NULL,
    failures integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.contract_notices (
    team_number integer NOT NULL,
    contract_end_date date NOT NULL,
    kind text NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT contract_notices_kind_check CHECK ((kind = ANY (ARRAY['reminder_30'::text, 'reminder_7'::text, 'export_ready'::text])))
);

CREATE TABLE public.day_plan_blocks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    event_key text NOT NULL,
    day date NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    grp text DEFAULT 'team'::text NOT NULL,
    title text NOT NULL,
    location text,
    note text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT day_plan_blocks_event_key_len CHECK (((char_length(event_key) >= 4) AND (char_length(event_key) <= 32))),
    CONSTRAINT day_plan_blocks_grp CHECK ((grp = ANY (ARRAY['team'::text, 'drive'::text, 'pit'::text, 'scouting'::text, 'judging'::text, 'other'::text]))),
    CONSTRAINT day_plan_blocks_location_len CHECK (((location IS NULL) OR (char_length(location) <= 80))),
    CONSTRAINT day_plan_blocks_note_len CHECK (((note IS NULL) OR (char_length(note) <= 500))),
    CONSTRAINT day_plan_blocks_time CHECK (((ends_at > starts_at) AND ((ends_at - starts_at) <= '16:00:00'::interval))),
    CONSTRAINT day_plan_blocks_title_len CHECK (((char_length(title) >= 1) AND (char_length(title) <= 80)))
);

CREATE TABLE public.day_plan_people (
    block_id uuid NOT NULL,
    user_id uuid NOT NULL,
    team_number integer NOT NULL
);

CREATE TABLE public.event_replays (
    team_number integer NOT NULL,
    event_key text NOT NULL,
    as_team integer NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    set_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT event_replays_as_team_range CHECK (((as_team >= 1) AND (as_team <= 99999))),
    CONSTRAINT event_replays_event_key_fmt CHECK ((event_key ~ '^[0-9]{4}[a-z0-9]{1,16}$'::text))
);

CREATE TABLE public.follows (
    user_id uuid NOT NULL,
    team_number integer NOT NULL
);

CREATE TABLE public.hour_adjustments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    user_id uuid,
    minutes integer NOT NULL,
    reason text NOT NULL,
    kind text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_by uuid,
    decided_by uuid,
    decided_at timestamp with time zone,
    season integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ha_rules CHECK ((((kind = 'admin_adjustment'::text) AND (status = 'approved'::text) AND (minutes <> 0)) OR ((kind = 'member_submission'::text) AND (status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])) AND (minutes > 0)))),
    CONSTRAINT hour_adjustments_kind_check CHECK ((kind = ANY (ARRAY['admin_adjustment'::text, 'member_submission'::text]))),
    CONSTRAINT hour_adjustments_reason_check CHECK ((TRIM(BOTH FROM reason) <> ''::text)),
    CONSTRAINT hour_adjustments_reason_len CHECK ((length(reason) <= 1000)),
    CONSTRAINT hour_adjustments_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);

CREATE TABLE public.idea_cards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    name text NOT NULL,
    notes text,
    is_general boolean DEFAULT false NOT NULL,
    link_count integer DEFAULT 0 NOT NULL,
    comment_count integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT idea_cards_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 100))),
    CONSTRAINT idea_cards_name_len CHECK ((length(name) <= 200)),
    CONSTRAINT idea_cards_notes_check CHECK (((notes IS NULL) OR (char_length(notes) <= 10000))),
    CONSTRAINT idea_cards_notes_len CHECK ((length(notes) <= 10000))
);

CREATE TABLE public.idea_comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    card_id uuid NOT NULL,
    author_id uuid,
    body text NOT NULL,
    deleted boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT idea_comments_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 2000))),
    CONSTRAINT idea_comments_body_len CHECK ((length(body) <= 4000))
);

CREATE TABLE public.idea_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    card_id uuid NOT NULL,
    label text NOT NULL,
    url text NOT NULL,
    added_by uuid,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT idea_links_label_check CHECK (((char_length(label) >= 1) AND (char_length(label) <= 200))),
    CONSTRAINT idea_links_label_len CHECK ((length(label) <= 200)),
    CONSTRAINT idea_links_url_check CHECK (((char_length(url) >= 1) AND (char_length(url) <= 2000))),
    CONSTRAINT idea_links_url_len CHECK ((length(url) <= 2048))
);

CREATE TABLE public.idea_members (
    team_number integer NOT NULL,
    user_id uuid NOT NULL,
    granted_by uuid,
    granted_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.idea_todos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    idea_id uuid NOT NULL,
    team_number integer NOT NULL,
    title text NOT NULL,
    status text DEFAULT 'not_started'::text NOT NULL,
    "position" integer NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT idea_todos_status_check CHECK ((status = ANY (ARRAY['not_started'::text, 'in_progress'::text, 'completed'::text]))),
    CONSTRAINT idea_todos_title_check CHECK ((TRIM(BOTH FROM title) <> ''::text)),
    CONSTRAINT idea_todos_title_len CHECK ((length(title) <= 300))
);

CREATE TABLE public.inventory_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    name text NOT NULL,
    quantity integer DEFAULT 0 NOT NULL,
    cost numeric(10,2),
    link text,
    notes text,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_items_cost_check CHECK (((cost IS NULL) OR (cost >= (0)::numeric))),
    CONSTRAINT inventory_items_link_check CHECK (((link IS NULL) OR (TRIM(BOTH FROM link) <> ''::text))),
    CONSTRAINT inventory_items_link_len CHECK ((length(link) <= 2048)),
    CONSTRAINT inventory_items_name_check CHECK ((TRIM(BOTH FROM name) <> ''::text)),
    CONSTRAINT inventory_items_name_len CHECK ((length(name) <= 200)),
    CONSTRAINT inventory_items_notes_len CHECK ((length(notes) <= 4000)),
    CONSTRAINT inventory_items_quantity_check CHECK ((quantity >= 0))
);

CREATE TABLE public.invite_link_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token text NOT NULL,
    attempted_at timestamp with time zone DEFAULT now() NOT NULL,
    ip text
);

CREATE TABLE public.invite_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token text NOT NULL,
    team_number integer NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '7 days'::interval) NOT NULL,
    used_at timestamp with time zone,
    used_by uuid,
    used_ip text,
    skip_referral_email boolean DEFAULT false NOT NULL,
    purpose text DEFAULT 'mentor_invite'::text NOT NULL,
    CONSTRAINT invite_links_purpose_check CHECK ((purpose = 'mentor_invite'::text))
);

CREATE TABLE public.invite_referrals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    referrer_id uuid,
    redeemed_by_name text,
    team_number integer,
    redeemed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.join_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    code text NOT NULL,
    type public.join_code_type NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT join_codes_code_canonical CHECK ((code = public.join_code_canon(code))),
    CONSTRAINT join_codes_no_active_lead CHECK ((NOT ((type = 'lead'::public.join_code_type) AND active)))
);

CREATE TABLE public.kiosk_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    meeting_id uuid,
    started_by uuid,
    token_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    ended_reason text,
    ended_by uuid,
    exit_failures integer DEFAULT 0 NOT NULL,
    exit_locked_until timestamp with time zone,
    search_window_start timestamp with time zone,
    search_count integer DEFAULT 0 NOT NULL,
    require_pin boolean DEFAULT false NOT NULL,
    location_id uuid,
    mode text DEFAULT 'meeting'::text NOT NULL,
    expires_at timestamp with time zone,
    sign_window_start timestamp with time zone,
    sign_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT kiosk_sessions_ended_pair CHECK (((ended_at IS NULL) = (ended_reason IS NULL))),
    CONSTRAINT kiosk_sessions_ended_reason_check CHECK ((ended_reason = ANY (ARRAY['exit'::text, 'stopped'::text, 'expired'::text]))),
    CONSTRAINT kiosk_sessions_mode_check CHECK ((mode = ANY (ARRAY['meeting'::text, 'open'::text]))),
    CONSTRAINT kiosk_sessions_mode_shape CHECK ((((mode = 'meeting'::text) AND (meeting_id IS NOT NULL) AND (expires_at IS NULL)) OR ((mode = 'open'::text) AND (meeting_id IS NULL) AND (expires_at IS NOT NULL))))
);

CREATE TABLE public.match_form_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    season integer NOT NULL,
    name text NOT NULL,
    fields jsonb NOT NULL,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT match_form_templates_name_len CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60))),
    CONSTRAINT match_form_templates_season CHECK (((season >= 2020) AND (season <= 2100))),
    CONSTRAINT match_form_templates_valid CHECK ((public.match_form_problem(fields) IS NULL))
);

CREATE TABLE public.match_form_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    season integer NOT NULL,
    version integer,
    status text DEFAULT 'draft'::text NOT NULL,
    fields jsonb NOT NULL,
    form_text text DEFAULT ''::text NOT NULL,
    based_on_version uuid,
    based_on_template uuid,
    created_by uuid,
    author_id uuid,
    published_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT match_form_versions_draft_shape CHECK ((((status = 'draft'::text) AND (version IS NULL) AND (published_at IS NULL)) OR ((status = 'published'::text) AND ((version >= 1) AND (version <= 500)) AND (published_at IS NOT NULL)))),
    CONSTRAINT match_form_versions_season CHECK (((season >= 2020) AND (season <= 2100))),
    CONSTRAINT match_form_versions_status CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text]))),
    CONSTRAINT match_form_versions_text_len CHECK ((char_length(form_text) <= 20000)),
    CONSTRAINT match_form_versions_valid CHECK ((public.match_form_problem(fields) IS NULL))
);

CREATE TABLE public.meeting_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    meeting_id uuid NOT NULL,
    code text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    generated_by uuid,
    generated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.meeting_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    meeting_id uuid NOT NULL,
    author_id uuid,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT meeting_notes_body_len CHECK ((length(body) <= 20000))
);

CREATE TABLE public.meeting_reminders_sent (
    meeting_id uuid NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.meeting_rsvps (
    meeting_id uuid NOT NULL,
    user_id uuid,
    team_number integer NOT NULL,
    response public.rsvp_response NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    CONSTRAINT meeting_rsvps_note_len CHECK ((length(note) <= 1000))
);

CREATE TABLE public.membership_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    team_number integer NOT NULL,
    role public.team_role NOT NULL,
    joined_at timestamp with time zone NOT NULL,
    left_at timestamp with time zone,
    team_visible boolean DEFAULT true NOT NULL
);

CREATE TABLE public.message_archive (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    message_id uuid NOT NULL,
    kind text NOT NULL,
    team_number integer NOT NULL,
    channel_id uuid,
    channel_name text,
    author_id uuid,
    body text,
    attachment_id uuid,
    sent_at timestamp with time zone NOT NULL,
    archived_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT message_archive_body_len CHECK ((length(body) <= 2000)),
    CONSTRAINT message_archive_channel_name_len CHECK ((length(channel_name) <= 100)),
    CONSTRAINT message_archive_kind_check CHECK ((kind = ANY (ARRAY['edited'::text, 'unsent'::text, 'file_removed'::text, 'channel_deleted'::text])))
);

CREATE TABLE public.message_reactions (
    message_id uuid NOT NULL,
    user_id uuid,
    emoji text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    CONSTRAINT message_reactions_emoji_check CHECK ((emoji = ANY (ARRAY['👍'::text, '❤️'::text, '😂'::text, '🎉'::text, '🤔'::text])))
);

CREATE TABLE public.messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    channel_id uuid NOT NULL,
    author_id uuid,
    body text,
    deleted boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    mod_flagged boolean DEFAULT false NOT NULL,
    attachment_id uuid,
    reply_to_id uuid,
    edited boolean DEFAULT false NOT NULL,
    CONSTRAINT messages_body_len CHECK ((length(body) <= 2000))
);

CREATE TABLE public.moderation_results (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    content_type text NOT NULL,
    content_id uuid NOT NULL,
    screen_result jsonb NOT NULL,
    pii_stripped boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.notification_prefs (
    user_id uuid NOT NULL,
    prefs jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE public.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    team_number integer
);

CREATE TABLE public.orphan_notices (
    team_number integer NOT NULL,
    orphaned_at timestamp with time zone NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.our_robot (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    season integer DEFAULT (EXTRACT(year FROM now()))::integer NOT NULL,
    data jsonb DEFAULT '{}'::jsonb NOT NULL,
    photos text[] DEFAULT '{}'::text[] NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT our_robot_data_len CHECK ((length((data)::text) <= 200000))
);

CREATE TABLE public.parent_contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    student_user_id uuid,
    parent_email text NOT NULL,
    child_name text NOT NULL,
    notify_announcements boolean DEFAULT true NOT NULL,
    notify_meetings boolean DEFAULT true NOT NULL,
    notify_competition boolean DEFAULT false NOT NULL,
    added_by uuid,
    unsubscribe_token text DEFAULT (replace((gen_random_uuid())::text, '-'::text, ''::text) || replace((gen_random_uuid())::text, '-'::text, ''::text)) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT parent_contacts_child_name_check CHECK ((TRIM(BOTH FROM child_name) <> ''::text)),
    CONSTRAINT parent_contacts_child_name_len CHECK ((length(child_name) <= 200)),
    CONSTRAINT parent_contacts_parent_email_check CHECK ((TRIM(BOTH FROM parent_email) <> ''::text)),
    CONSTRAINT parent_contacts_parent_email_check1 CHECK ((parent_email = lower(parent_email))),
    CONSTRAINT parent_contacts_parent_email_check2 CHECK ((parent_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'::text)),
    CONSTRAINT parent_contacts_parent_email_len CHECK ((length(parent_email) <= 254))
);

CREATE TABLE public.part_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    project_id uuid,
    title text NOT NULL,
    item_name text,
    quantity text,
    estimated_cost text,
    reason text,
    link text,
    note text,
    status public.part_request_status DEFAULT 'pending'::public.part_request_status NOT NULL,
    resolved_by uuid,
    resolved_note text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    project_name_snapshot text,
    CONSTRAINT part_requests_item_name_len CHECK ((length(item_name) <= 300)),
    CONSTRAINT part_requests_link_len CHECK ((length(link) <= 2048)),
    CONSTRAINT part_requests_note_len CHECK ((length(note) <= 2000)),
    CONSTRAINT part_requests_reason_len CHECK ((length(reason) <= 2000)),
    CONSTRAINT part_requests_resolved_note_len CHECK ((length(resolved_note) <= 2000)),
    CONSTRAINT part_requests_title_check CHECK ((TRIM(BOTH FROM title) <> ''::text)),
    CONSTRAINT part_requests_title_len CHECK ((length(title) <= 300))
);

CREATE TABLE public.pending_storage_deletions (
    bucket_id text NOT NULL,
    object_name text NOT NULL,
    for_team integer,
    queued_at timestamp with time zone DEFAULT now() NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text
);

CREATE TABLE public.picklists (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    event_key text NOT NULL,
    entries jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT picklists_entries_len CHECK ((length((entries)::text) <= 200000))
);

CREATE TABLE public.pit_form_config (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    page_number integer NOT NULL,
    page_title text NOT NULL,
    questions jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pit_form_config_page_number_check CHECK (((page_number >= 1) AND (page_number <= 16))),
    CONSTRAINT pit_form_config_page_title_len CHECK ((length(page_title) <= 200)),
    CONSTRAINT pit_form_config_questions_len CHECK ((length((questions)::text) <= 100000))
);

CREATE TABLE public.pit_scouting (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    target_team_number integer NOT NULL,
    event_key text,
    data jsonb DEFAULT '{}'::jsonb NOT NULL,
    photos text[] DEFAULT '{}'::text[] NOT NULL,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pit_scouting_data_len CHECK ((length((data)::text) <= 200000))
);

CREATE TABLE public.poll_votes (
    poll_id uuid NOT NULL,
    user_id uuid,
    selected_options jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    CONSTRAINT poll_votes_selected_options_check CHECK ((jsonb_typeof(selected_options) = 'array'::text))
);

CREATE TABLE public.polls (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    channel_id uuid NOT NULL,
    announcement_id uuid,
    question text NOT NULL,
    options jsonb DEFAULT '[]'::jsonb NOT NULL,
    poll_type public.poll_type DEFAULT 'single'::public.poll_type NOT NULL,
    closes_at timestamp with time zone,
    closed_by uuid,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    message_id uuid,
    CONSTRAINT polls_one_host CHECK (((announcement_id IS NULL) <> (message_id IS NULL))),
    CONSTRAINT polls_options_check CHECK ((jsonb_typeof(options) = 'array'::text)),
    CONSTRAINT polls_options_len CHECK ((length((options)::text) <= 3000)),
    CONSTRAINT polls_question_check CHECK ((TRIM(BOTH FROM question) <> ''::text)),
    CONSTRAINT polls_question_len CHECK ((length(question) <= 300))
);

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    display_name text NOT NULL,
    avatar_url text,
    timezone_override text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    trusted boolean DEFAULT false NOT NULL,
    first_name text,
    last_name text,
    username text,
    invite_redemptions_count integer DEFAULT 0 NOT NULL,
    is_admin boolean DEFAULT false NOT NULL,
    primary_sub_team_id uuid,
    age_verified_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT invite_redemptions_count_non_negative CHECK ((invite_redemptions_count >= 0)),
    CONSTRAINT profiles_display_name_len CHECK ((length(display_name) <= 100)),
    CONSTRAINT profiles_first_name_len CHECK ((length(first_name) <= 100)),
    CONSTRAINT profiles_last_name_len CHECK ((length(last_name) <= 100)),
    CONSTRAINT profiles_username_len CHECK ((length(username) <= 100))
);

CREATE TABLE public.project_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    url text NOT NULL,
    label text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT project_links_label_len CHECK ((length(label) <= 200)),
    CONSTRAINT project_links_url_check CHECK ((TRIM(BOTH FROM url) <> ''::text)),
    CONSTRAINT project_links_url_len CHECK ((length(url) <= 2048))
);

CREATE TABLE public.project_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    title text NOT NULL,
    description text,
    assignee_id uuid,
    due_date date,
    status public.task_status DEFAULT 'not_started'::public.task_status NOT NULL,
    priority public.task_priority DEFAULT 'medium'::public.task_priority NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT project_tasks_description_len CHECK ((length(description) <= 10000)),
    CONSTRAINT project_tasks_title_check CHECK ((TRIM(BOTH FROM title) <> ''::text)),
    CONSTRAINT project_tasks_title_len CHECK ((length(title) <= 300))
);

CREATE TABLE public.projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    title text NOT NULL,
    description text,
    status public.project_status DEFAULT 'planning'::public.project_status NOT NULL,
    sub_team_id uuid,
    start_date date,
    end_date date,
    "position" integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT projects_description_len CHECK ((length(description) <= 10000)),
    CONSTRAINT projects_title_check CHECK ((TRIM(BOTH FROM title) <> ''::text)),
    CONSTRAINT projects_title_len CHECK ((length(title) <= 300))
);

CREATE TABLE public.reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    reporter_id uuid NOT NULL,
    content_type text NOT NULL,
    content_id uuid NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.safety_contacts (
    team_number integer NOT NULL,
    user_id uuid NOT NULL,
    added_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.safety_flags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    user_id uuid,
    category text NOT NULL,
    matched_phrase text NOT NULL,
    snapshot text NOT NULL,
    source_table text,
    source_id uuid,
    source_column text,
    context jsonb DEFAULT '{}'::jsonb NOT NULL,
    blocked boolean NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    handled_by uuid,
    handled_at timestamp with time zone,
    note text,
    alert_sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT safety_flags_category_check CHECK ((category = ANY (ARRAY['self_harm'::text, 'harassment'::text]))),
    CONSTRAINT safety_flags_status_check CHECK ((status = ANY (ARRAY['open'::text, 'checked_in'::text, 'false_alarm'::text])))
);

CREATE TABLE public.safety_outside_contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    email text NOT NULL,
    added_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT safety_outside_contacts_email_check CHECK (((email = lower(email)) AND (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'::text) AND (length(email) <= 254)))
);

CREATE TABLE public.safety_reminder_log (
    team_number integer NOT NULL,
    sent_on date NOT NULL
);

CREATE TABLE public.saved_teams (
    user_id uuid NOT NULL,
    team_number integer NOT NULL,
    saved_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.scheduled_calls (
    id bigint NOT NULL,
    fn text NOT NULL,
    mode text,
    request_id bigint,
    called_at timestamp with time zone DEFAULT now() NOT NULL,
    status_code integer,
    timed_out boolean,
    error text,
    CONSTRAINT scheduled_calls_error_check CHECK ((char_length(error) <= 200))
);

ALTER TABLE public.scheduled_calls ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.scheduled_calls_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.scout_form_config (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    hidden_questions text[] DEFAULT '{}'::text[] NOT NULL,
    custom_questions jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT scout_form_config_custom_questions_len CHECK ((length((custom_questions)::text) <= 100000))
);

CREATE TABLE public.scout_signing_keys (
    user_id uuid NOT NULL,
    key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT scout_signing_keys_key_check CHECK ((key ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.scouting_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    event_key text NOT NULL,
    match_key text NOT NULL,
    scout_id uuid NOT NULL,
    target_team integer NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    CONSTRAINT scouting_assignments_status_check CHECK ((status = ANY (ARRAY['active'::text, 'dismissed'::text])))
);

CREATE TABLE public.scouting_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    season integer NOT NULL,
    event_key text NOT NULL,
    match_key text NOT NULL,
    target_team integer NOT NULL,
    scout_id uuid,
    data jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    scout_mode text DEFAULT 'free'::text NOT NULL,
    form_version_id uuid,
    client_id uuid,
    CONSTRAINT scouting_entries_data_len CHECK ((length((data)::text) <= 100000)),
    CONSTRAINT scouting_entries_scout_mode_check CHECK ((scout_mode = ANY (ARRAY['assigned'::text, 'structured'::text, 'free'::text])))
);

CREATE TABLE public.season_archive (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    season integer NOT NULL,
    archived_at timestamp with time zone DEFAULT now() NOT NULL,
    hours_by_member jsonb DEFAULT '[]'::jsonb NOT NULL,
    build_log_entries jsonb DEFAULT '[]'::jsonb NOT NULL,
    scouting_counts_by_member jsonb DEFAULT '[]'::jsonb NOT NULL,
    budget_summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    project_summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    inventory_summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    title text,
    CONSTRAINT season_archive_title_len CHECK ((length(title) <= 300))
);

CREATE TABLE public.season_configs (
    season integer NOT NULL,
    config jsonb NOT NULL,
    published_at timestamp with time zone
);

CREATE TABLE public.server_created_accounts (
    email text NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:10:00'::interval) NOT NULL,
    CONSTRAINT server_created_accounts_email_check CHECK ((email = lower(email)))
);

CREATE TABLE public.signins (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    meeting_id uuid NOT NULL,
    user_id uuid,
    clock_in_at timestamp with time zone DEFAULT now() NOT NULL,
    clock_out_at timestamp with time zone,
    auto_closed boolean DEFAULT false NOT NULL,
    adjusted_by uuid,
    sub_team_id uuid,
    source text DEFAULT 'code'::text NOT NULL,
    kiosk_session_id uuid,
    clock_out_source text,
    clock_out_kiosk_session_id uuid,
    location_id uuid,
    location_name text,
    needs_review boolean DEFAULT false NOT NULL,
    reviewed_at timestamp with time zone,
    reviewed_by uuid,
    CONSTRAINT signins_clock_out_source_check CHECK ((clock_out_source = ANY (ARRAY['self'::text, 'kiosk'::text, 'meeting_end'::text, 'sign_out_all'::text, 'open_cutoff'::text, 'open_max'::text]))),
    CONSTRAINT signins_kiosk_id_pair CHECK (((kiosk_session_id IS NULL) OR (source = 'kiosk'::text))),
    CONSTRAINT signins_location_name_len CHECK (((location_name IS NULL) OR (char_length(location_name) <= 60))),
    CONSTRAINT signins_out_kiosk_id_pair CHECK (((clock_out_kiosk_session_id IS NULL) OR (clock_out_source = 'kiosk'::text))),
    CONSTRAINT signins_source_check CHECK ((source = ANY (ARRAY['code'::text, 'kiosk'::text])))
);

CREATE TABLE public.signup_auditors (
    user_id uuid NOT NULL,
    team_number integer NOT NULL,
    invite_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.signup_memberships (
    user_id uuid NOT NULL,
    team_number integer NOT NULL,
    role public.team_role NOT NULL,
    via text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT signup_memberships_role_check CHECK ((role = ANY (ARRAY['student'::public.team_role, 'pending_mentor'::public.team_role])))
);

CREATE TABLE public.sub_team_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sub_team_id uuid NOT NULL,
    url text NOT NULL,
    label text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sub_team_links_label_len CHECK ((length(label) <= 200)),
    CONSTRAINT sub_team_links_url_check CHECK ((TRIM(BOTH FROM url) <> ''::text)),
    CONSTRAINT sub_team_links_url_len CHECK ((length(url) <= 2048))
);

CREATE TABLE public.sub_team_members (
    sub_team_id uuid NOT NULL,
    user_id uuid NOT NULL,
    team_number integer NOT NULL
);

CREATE TABLE public.sub_teams (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    name text NOT NULL,
    color text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    is_general boolean DEFAULT false NOT NULL,
    CONSTRAINT sub_teams_name_check CHECK ((TRIM(BOTH FROM name) <> ''::text)),
    CONSTRAINT sub_teams_name_len CHECK ((length(name) <= 100))
);

CREATE TABLE public.task_comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    task_id uuid NOT NULL,
    author_id uuid,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT task_comments_body_check CHECK ((TRIM(BOTH FROM body) <> ''::text)),
    CONSTRAINT task_comments_body_len CHECK ((length(body) <= 4000))
);

CREATE TABLE public.team_auditors (
    team_number integer NOT NULL,
    user_id uuid NOT NULL,
    invited_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.team_claims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    claimer_id uuid NOT NULL,
    tier public.claim_tier NOT NULL,
    evidence_ref text,
    status public.claim_status DEFAULT 'pending'::public.claim_status NOT NULL,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    hint_email text,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    review_token text,
    review_token_expires_at timestamp with time zone DEFAULT (now() + '7 days'::interval)
);

CREATE TABLE public.team_exports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    export_id uuid NOT NULL,
    team_number integer NOT NULL,
    reason text NOT NULL,
    part integer NOT NULL,
    parts integer NOT NULL,
    storage_path text NOT NULL,
    size_bytes bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT team_exports_reason_check CHECK ((reason = ANY (ARRAY['in_app'::text, 'contract_end'::text])))
);

CREATE TABLE public.team_files (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    uploader_id uuid,
    filename text NOT NULL,
    storage_path text NOT NULL,
    size_bytes bigint NOT NULL,
    mime_type text NOT NULL,
    context text DEFAULT 'files'::text NOT NULL,
    context_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    title text,
    CONSTRAINT team_files_filename_len CHECK ((length(filename) <= 300)),
    CONSTRAINT team_files_title_len CHECK ((length(title) <= 300))
);

CREATE TABLE public.team_kiosk_settings (
    team_number integer NOT NULL,
    location_pick boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid
);

CREATE TABLE public.team_locations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    name text NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    archived_at timestamp with time zone,
    created_by uuid DEFAULT auth.uid(),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT team_locations_name_len CHECK ((((char_length(name) >= 1) AND (char_length(name) <= 60)) AND (btrim(name) <> ''::text))),
    CONSTRAINT team_locations_sort_range CHECK (((sort >= 0) AND (sort <= 10000)))
);

CREATE TABLE public.team_members (
    team_number integer NOT NULL,
    user_id uuid NOT NULL,
    role public.team_role DEFAULT 'student'::public.team_role NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    perm_manage_schedule boolean DEFAULT false NOT NULL,
    perm_manage_projects_scouting boolean DEFAULT false NOT NULL,
    perm_manage_roster boolean DEFAULT false NOT NULL,
    perm_budget boolean DEFAULT false NOT NULL,
    perm_message_parents boolean DEFAULT false NOT NULL,
    is_backup_admin boolean DEFAULT false NOT NULL,
    mentor_offered_at timestamp with time zone,
    mentor_offered_by uuid,
    is_student_lead boolean DEFAULT false NOT NULL,
    CONSTRAINT team_members_backup_is_mentor CHECK (((NOT is_backup_admin) OR (role = 'mentor'::public.team_role))),
    CONSTRAINT team_members_mentor_offer_student CHECK (((mentor_offered_at IS NULL) OR (role = 'student'::public.team_role))),
    CONSTRAINT team_members_no_lead_role CHECK ((role <> 'lead'::public.team_role)),
    CONSTRAINT team_members_pending_has_no_perms CHECK (((role <> 'pending_mentor'::public.team_role) OR (NOT (perm_manage_schedule OR perm_manage_projects_scouting OR perm_manage_roster OR perm_budget OR perm_message_parents)))),
    CONSTRAINT team_members_student_lead_is_student CHECK (((NOT is_student_lead) OR (role = 'student'::public.team_role)))
);

CREATE TABLE public.team_modules (
    team_number integer NOT NULL,
    off text[] DEFAULT '{}'::text[] NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    CONSTRAINT team_modules_known CHECK ((off <@ public.team_feature_keys()))
);

CREATE TABLE public.team_open_kiosk_settings (
    team_number integer NOT NULL,
    cutoff_local time without time zone DEFAULT '22:00:00'::time without time zone NOT NULL,
    max_minutes integer DEFAULT 360 NOT NULL,
    forgot_policy text DEFAULT 'zero'::text NOT NULL,
    window_days smallint[],
    window_from time without time zone,
    window_until time without time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    CONSTRAINT open_kiosk_max_range CHECK (((max_minutes >= 60) AND (max_minutes <= 960))),
    CONSTRAINT open_kiosk_policy CHECK ((forgot_policy = ANY (ARRAY['zero'::text, 'count'::text]))),
    CONSTRAINT open_kiosk_window_days CHECK (((window_days IS NULL) OR (((cardinality(window_days) >= 1) AND (cardinality(window_days) <= 7)) AND (window_days <@ ARRAY[(0)::smallint, (1)::smallint, (2)::smallint, (3)::smallint, (4)::smallint, (5)::smallint, (6)::smallint])))),
    CONSTRAINT open_kiosk_window_order CHECK (((window_from IS NULL) OR (window_from <> window_until))),
    CONSTRAINT open_kiosk_window_pair CHECK ((((window_from IS NULL) = (window_until IS NULL)) AND ((window_from IS NULL) = (window_days IS NULL))))
);

CREATE TABLE public.team_setup_state (
    team_number integer NOT NULL,
    checklist_dismissed_at timestamp with time zone,
    dismissed_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.team_strategic_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_number integer NOT NULL,
    target_team_number integer NOT NULL,
    season integer DEFAULT (EXTRACT(year FROM now()))::integer NOT NULL,
    strength text,
    weakness text,
    issues text,
    compatibility text,
    notes text,
    custom_answers jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT team_strategic_notes_compatibility_check CHECK (((compatibility IS NULL) OR (compatibility = ANY (ARRAY['yes'::text, 'maybe'::text, 'no'::text])))),
    CONSTRAINT team_strategic_notes_custom_answers_len CHECK ((length((custom_answers)::text) <= 50000)),
    CONSTRAINT team_strategic_notes_issues_len CHECK ((length(issues) <= 10000)),
    CONSTRAINT team_strategic_notes_notes_len CHECK ((length(notes) <= 10000)),
    CONSTRAINT team_strategic_notes_strength_len CHECK ((length(strength) <= 10000)),
    CONSTRAINT team_strategic_notes_weakness_len CHECK ((length(weakness) <= 10000))
);

CREATE TABLE public.teams (
    team_number integer NOT NULL,
    name text NOT NULL,
    city text,
    state_prov text,
    country text,
    rookie_year integer,
    timezone text DEFAULT 'America/New_York'::text NOT NULL,
    logo_url text,
    bio text,
    links jsonb DEFAULT '[]'::jsonb NOT NULL,
    status public.team_status DEFAULT 'unclaimed'::public.team_status NOT NULL,
    orphaned_at timestamp with time zone,
    tba_synced_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    socials jsonb,
    build_log_public boolean DEFAULT false NOT NULL,
    contract_end_date date,
    internal boolean DEFAULT false NOT NULL,
    kiosk_require_pin boolean DEFAULT false NOT NULL,
    CONSTRAINT teams_bio_len CHECK ((length(bio) <= 1000)),
    CONSTRAINT teams_links_len CHECK ((length((links)::text) <= 20000)),
    CONSTRAINT teams_socials_len CHECK ((length((socials)::text) <= 5000))
);

CREATE TABLE public.votes (
    user_id uuid NOT NULL,
    post_id uuid NOT NULL,
    value smallint NOT NULL,
    CONSTRAINT votes_value_check CHECK ((value = ANY (ARRAY['-1'::integer, 1])))
);

ALTER TABLE ONLY public.account_deletion_schedule
    ADD CONSTRAINT account_deletion_schedule_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.ai_overview_batches
    ADD CONSTRAINT ai_overview_batches_anthropic_batch_id_key UNIQUE (anthropic_batch_id);

ALTER TABLE ONLY public.ai_overview_batches
    ADD CONSTRAINT ai_overview_batches_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ai_overview_requests
    ADD CONSTRAINT ai_overview_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ai_summaries
    ADD CONSTRAINT ai_summaries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ai_team_overviews
    ADD CONSTRAINT ai_team_overviews_pkey PRIMARY KEY (team_number);

ALTER TABLE ONLY public.announcement_dismissals
    ADD CONSTRAINT announcement_dismissals_pkey PRIMARY KEY (announcement_id, user_id);

ALTER TABLE ONLY public.announcements
    ADD CONSTRAINT announcements_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.api_cache
    ADD CONSTRAINT api_cache_pkey PRIMARY KEY (cache_key);

ALTER TABLE ONLY public.attendance_pins
    ADD CONSTRAINT attendance_pins_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.auditor_invite_attempts
    ADD CONSTRAINT auditor_invite_attempts_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.auditor_invites
    ADD CONSTRAINT auditor_invites_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.auditor_invites
    ADD CONSTRAINT auditor_invites_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY public.blocks_mutes
    ADD CONSTRAINT blocks_mutes_pkey PRIMARY KEY (user_id, target_user_id, kind);

ALTER TABLE ONLY public.board_comment_votes
    ADD CONSTRAINT board_comment_votes_pkey PRIMARY KEY (comment_id, user_id);

ALTER TABLE ONLY public.board_comments
    ADD CONSTRAINT board_comments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.board_posts
    ADD CONSTRAINT board_posts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.budget_categories
    ADD CONSTRAINT budget_categories_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.budget_categories
    ADD CONSTRAINT budget_categories_team_number_name_key UNIQUE (team_number, name);

ALTER TABLE ONLY public.budget_expenses
    ADD CONSTRAINT budget_expenses_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.budget_funding_categories
    ADD CONSTRAINT budget_funding_categories_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.budget_funding_categories
    ADD CONSTRAINT budget_funding_categories_team_number_name_key UNIQUE (team_number, name);

ALTER TABLE ONLY public.budget_funding
    ADD CONSTRAINT budget_funding_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.build_log_comment_votes
    ADD CONSTRAINT build_log_comment_votes_pkey PRIMARY KEY (comment_id, user_id);

ALTER TABLE ONLY public.build_log_comments
    ADD CONSTRAINT build_log_comments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.build_log_entries
    ADD CONSTRAINT build_log_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.build_log_likes
    ADD CONSTRAINT build_log_likes_natural_key UNIQUE (entry_id, user_id);

ALTER TABLE ONLY public.build_log_likes
    ADD CONSTRAINT build_log_likes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.channel_members
    ADD CONSTRAINT channel_members_pkey PRIMARY KEY (channel_id, user_id);

ALTER TABLE ONLY public.channels
    ADD CONSTRAINT channels_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.channels
    ADD CONSTRAINT channels_team_number_name_key UNIQUE (team_number, name);

ALTER TABLE ONLY public.checkin_sends
    ADD CONSTRAINT checkin_sends_pkey PRIMARY KEY (user_id, week_start);

ALTER TABLE ONLY public.checkin_tokens
    ADD CONSTRAINT checkin_tokens_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.checkin_tokens
    ADD CONSTRAINT checkin_tokens_token_key UNIQUE (token);

ALTER TABLE ONLY public.client_errors
    ADD CONSTRAINT client_errors_fingerprint_key UNIQUE (fingerprint);

ALTER TABLE ONLY public.client_errors
    ADD CONSTRAINT client_errors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.clock_in_attempts
    ADD CONSTRAINT clock_in_attempts_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.contract_notices
    ADD CONSTRAINT contract_notices_pkey PRIMARY KEY (team_number, contract_end_date, kind);

ALTER TABLE ONLY public.day_plan_blocks
    ADD CONSTRAINT day_plan_blocks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.day_plan_people
    ADD CONSTRAINT day_plan_people_pkey PRIMARY KEY (block_id, user_id);

ALTER TABLE ONLY public.event_replays
    ADD CONSTRAINT event_replays_pkey PRIMARY KEY (team_number);

ALTER TABLE ONLY public.follows
    ADD CONSTRAINT follows_pkey PRIMARY KEY (user_id, team_number);

ALTER TABLE ONLY public.hour_adjustments
    ADD CONSTRAINT hour_adjustments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.idea_cards
    ADD CONSTRAINT idea_cards_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.idea_comments
    ADD CONSTRAINT idea_comments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.idea_links
    ADD CONSTRAINT idea_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.idea_members
    ADD CONSTRAINT idea_members_pkey PRIMARY KEY (team_number, user_id);

ALTER TABLE ONLY public.idea_todos
    ADD CONSTRAINT idea_todos_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.inventory_items
    ADD CONSTRAINT inventory_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invite_link_attempts
    ADD CONSTRAINT invite_link_attempts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invite_links
    ADD CONSTRAINT invite_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invite_links
    ADD CONSTRAINT invite_links_token_key UNIQUE (token);

ALTER TABLE ONLY public.invite_referrals
    ADD CONSTRAINT invite_referrals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.join_codes
    ADD CONSTRAINT join_codes_code_key UNIQUE (code);

ALTER TABLE ONLY public.join_codes
    ADD CONSTRAINT join_codes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.kiosk_sessions
    ADD CONSTRAINT kiosk_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.kiosk_sessions
    ADD CONSTRAINT kiosk_sessions_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY public.match_form_templates
    ADD CONSTRAINT match_form_templates_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.match_form_versions
    ADD CONSTRAINT match_form_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_codes
    ADD CONSTRAINT meeting_codes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_notes
    ADD CONSTRAINT meeting_notes_meeting_id_unique UNIQUE (meeting_id);

ALTER TABLE ONLY public.meeting_notes
    ADD CONSTRAINT meeting_notes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_reminders_sent
    ADD CONSTRAINT meeting_reminders_sent_pkey PRIMARY KEY (meeting_id);

ALTER TABLE ONLY public.meeting_rsvps
    ADD CONSTRAINT meeting_rsvps_natural_key UNIQUE (meeting_id, user_id);

ALTER TABLE ONLY public.meeting_rsvps
    ADD CONSTRAINT meeting_rsvps_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meetings
    ADD CONSTRAINT meetings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.membership_history
    ADD CONSTRAINT membership_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.message_archive
    ADD CONSTRAINT message_archive_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.message_reactions
    ADD CONSTRAINT message_reactions_natural_key UNIQUE (message_id, user_id, emoji);

ALTER TABLE ONLY public.message_reactions
    ADD CONSTRAINT message_reactions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.moderation_results
    ADD CONSTRAINT moderation_results_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.notification_prefs
    ADD CONSTRAINT notification_prefs_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.orphan_notices
    ADD CONSTRAINT orphan_notices_pkey PRIMARY KEY (team_number);

ALTER TABLE ONLY public.our_robot
    ADD CONSTRAINT our_robot_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.our_robot
    ADD CONSTRAINT our_robot_team_number_season_key UNIQUE (team_number, season);

ALTER TABLE ONLY public.parent_contacts
    ADD CONSTRAINT parent_contacts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.parent_contacts
    ADD CONSTRAINT parent_contacts_student_user_id_parent_email_key UNIQUE (student_user_id, parent_email);

ALTER TABLE ONLY public.part_requests
    ADD CONSTRAINT part_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pending_storage_deletions
    ADD CONSTRAINT pending_storage_deletions_pkey PRIMARY KEY (bucket_id, object_name);

ALTER TABLE ONLY public.picklists
    ADD CONSTRAINT picklists_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.picklists
    ADD CONSTRAINT picklists_team_number_event_key_key UNIQUE (team_number, event_key);

ALTER TABLE ONLY public.pit_form_config
    ADD CONSTRAINT pit_form_config_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pit_form_config
    ADD CONSTRAINT pit_form_config_team_number_page_number_key UNIQUE (team_number, page_number);

ALTER TABLE ONLY public.pit_scouting
    ADD CONSTRAINT pit_scouting_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pit_scouting
    ADD CONSTRAINT pit_scouting_team_number_target_team_number_event_key_key UNIQUE NULLS NOT DISTINCT (team_number, target_team_number, event_key);

ALTER TABLE ONLY public.poll_votes
    ADD CONSTRAINT poll_votes_natural_key UNIQUE (poll_id, user_id);

ALTER TABLE ONLY public.poll_votes
    ADD CONSTRAINT poll_votes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.polls
    ADD CONSTRAINT polls_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.project_links
    ADD CONSTRAINT project_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.project_tasks
    ADD CONSTRAINT project_tasks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.safety_contacts
    ADD CONSTRAINT safety_contacts_pkey PRIMARY KEY (team_number, user_id);

ALTER TABLE ONLY public.safety_flags
    ADD CONSTRAINT safety_flags_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.safety_outside_contacts
    ADD CONSTRAINT safety_outside_contacts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.safety_outside_contacts
    ADD CONSTRAINT safety_outside_contacts_team_number_email_key UNIQUE (team_number, email);

ALTER TABLE ONLY public.safety_reminder_log
    ADD CONSTRAINT safety_reminder_log_pkey PRIMARY KEY (team_number, sent_on);

ALTER TABLE ONLY public.saved_teams
    ADD CONSTRAINT saved_teams_pkey PRIMARY KEY (user_id, team_number);

ALTER TABLE ONLY public.scheduled_calls
    ADD CONSTRAINT scheduled_calls_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.scout_form_config
    ADD CONSTRAINT scout_form_config_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.scout_form_config
    ADD CONSTRAINT scout_form_config_team_number_key UNIQUE (team_number);

ALTER TABLE ONLY public.scout_signing_keys
    ADD CONSTRAINT scout_signing_keys_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.scouting_assignments
    ADD CONSTRAINT scouting_assignments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.scouting_assignments
    ADD CONSTRAINT scouting_assignments_team_number_match_key_target_team_key UNIQUE (team_number, match_key, target_team);

ALTER TABLE ONLY public.scouting_entries
    ADD CONSTRAINT scouting_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.scouting_entries
    ADD CONSTRAINT scouting_entries_scout_client_key UNIQUE (scout_id, client_id);

ALTER TABLE ONLY public.scouting_entries
    ADD CONSTRAINT scouting_entries_team_number_match_key_target_team_scout_id_key UNIQUE (team_number, match_key, target_team, scout_id);

ALTER TABLE ONLY public.season_archive
    ADD CONSTRAINT season_archive_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.season_configs
    ADD CONSTRAINT season_configs_pkey PRIMARY KEY (season);

ALTER TABLE ONLY public.server_created_accounts
    ADD CONSTRAINT server_created_accounts_pkey PRIMARY KEY (email);

ALTER TABLE ONLY public.signins
    ADD CONSTRAINT signins_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.signup_auditors
    ADD CONSTRAINT signup_auditors_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.signup_memberships
    ADD CONSTRAINT signup_memberships_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.sub_team_links
    ADD CONSTRAINT sub_team_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sub_team_members
    ADD CONSTRAINT sub_team_members_pkey PRIMARY KEY (sub_team_id, user_id);

ALTER TABLE ONLY public.sub_teams
    ADD CONSTRAINT sub_teams_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sub_teams
    ADD CONSTRAINT sub_teams_team_number_name_key UNIQUE (team_number, name);

ALTER TABLE ONLY public.task_comments
    ADD CONSTRAINT task_comments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.team_auditors
    ADD CONSTRAINT team_auditors_one_team UNIQUE (user_id);

ALTER TABLE ONLY public.team_auditors
    ADD CONSTRAINT team_auditors_pkey PRIMARY KEY (team_number, user_id);

ALTER TABLE ONLY public.team_claims
    ADD CONSTRAINT team_claims_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.team_claims
    ADD CONSTRAINT team_claims_review_token_key UNIQUE (review_token);

ALTER TABLE ONLY public.team_exports
    ADD CONSTRAINT team_exports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.team_exports
    ADD CONSTRAINT team_exports_storage_path_key UNIQUE (storage_path);

ALTER TABLE ONLY public.team_files
    ADD CONSTRAINT team_files_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.team_files
    ADD CONSTRAINT team_files_storage_path_key UNIQUE (storage_path);

ALTER TABLE ONLY public.team_kiosk_settings
    ADD CONSTRAINT team_kiosk_settings_pkey PRIMARY KEY (team_number);

ALTER TABLE ONLY public.team_locations
    ADD CONSTRAINT team_locations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_pkey PRIMARY KEY (team_number, user_id);

ALTER TABLE ONLY public.team_modules
    ADD CONSTRAINT team_modules_pkey PRIMARY KEY (team_number);

ALTER TABLE ONLY public.team_open_kiosk_settings
    ADD CONSTRAINT team_open_kiosk_settings_pkey PRIMARY KEY (team_number);

ALTER TABLE ONLY public.team_setup_state
    ADD CONSTRAINT team_setup_state_pkey PRIMARY KEY (team_number);

ALTER TABLE ONLY public.team_strategic_notes
    ADD CONSTRAINT team_strategic_notes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.team_strategic_notes
    ADD CONSTRAINT team_strategic_notes_team_number_target_team_number_season_key UNIQUE (team_number, target_team_number, season);

ALTER TABLE ONLY public.teams
    ADD CONSTRAINT teams_pkey PRIMARY KEY (team_number);

ALTER TABLE ONLY public.votes
    ADD CONSTRAINT votes_pkey PRIMARY KEY (user_id, post_id);

CREATE INDEX ai_overview_requests_team_time ON public.ai_overview_requests USING btree (team_number, created_at);

CREATE INDEX audit_log_action_created_at ON public.audit_log USING btree (action, created_at);

CREATE INDEX budget_categories_team_number_idx ON public.budget_categories USING btree (team_number);

CREATE INDEX budget_expenses_category_id_idx ON public.budget_expenses USING btree (category_id);

CREATE INDEX budget_expenses_team_number_idx ON public.budget_expenses USING btree (team_number);

CREATE INDEX budget_funding_categories_team_number_idx ON public.budget_funding_categories USING btree (team_number);

CREATE INDEX budget_funding_category_id_idx ON public.budget_funding USING btree (category_id);

CREATE INDEX budget_funding_team_number_idx ON public.budget_funding USING btree (team_number);

CREATE INDEX build_log_entries_media_gin ON public.build_log_entries USING gin (media jsonb_path_ops);

CREATE INDEX build_log_entries_meeting_id_idx ON public.build_log_entries USING btree (meeting_id);

CREATE INDEX build_log_entries_project_ids_idx ON public.build_log_entries USING gin (project_ids);

CREATE INDEX build_log_entries_sub_team_id_idx ON public.build_log_entries USING btree (sub_team_id);

CREATE INDEX channel_members_user_idx ON public.channel_members USING btree (user_id, channel_id);

CREATE INDEX client_errors_first_seen ON public.client_errors USING btree (first_seen);

CREATE INDEX client_errors_last_seen ON public.client_errors USING btree (last_seen);

CREATE INDEX day_plan_blocks_team_event_day ON public.day_plan_blocks USING btree (team_number, event_key, day);

CREATE INDEX day_plan_people_team ON public.day_plan_people USING btree (team_number);

CREATE INDEX day_plan_people_user ON public.day_plan_people USING btree (user_id);

CREATE INDEX ha_team_season ON public.hour_adjustments USING btree (team_number, season, status);

CREATE INDEX ha_user_season ON public.hour_adjustments USING btree (user_id, team_number, season);

CREATE UNIQUE INDEX idea_cards_one_general_per_team ON public.idea_cards USING btree (team_number) WHERE (is_general = true);

CREATE INDEX idea_todos_idea_id_idx ON public.idea_todos USING btree (idea_id);

CREATE INDEX inventory_items_team_idx ON public.inventory_items USING btree (team_number);

CREATE INDEX invite_link_attempts_token_idx ON public.invite_link_attempts USING btree (token);

CREATE INDEX invite_links_active_idx ON public.invite_links USING btree (team_number, expires_at) WHERE (used_at IS NULL);

CREATE INDEX invite_links_team_idx ON public.invite_links USING btree (team_number);

CREATE INDEX invite_referrals_referrer_idx ON public.invite_referrals USING btree (referrer_id, redeemed_at DESC);

CREATE INDEX kiosk_sessions_open_idx ON public.kiosk_sessions USING btree (meeting_id) WHERE (ended_at IS NULL);

CREATE INDEX kiosk_sessions_open_running ON public.kiosk_sessions USING btree (team_number) WHERE ((mode = 'open'::text) AND (ended_at IS NULL));

CREATE INDEX match_form_versions_author ON public.match_form_versions USING btree (author_id);

CREATE INDEX match_form_versions_based_on_template ON public.match_form_versions USING btree (based_on_template);

CREATE INDEX match_form_versions_based_on_version ON public.match_form_versions USING btree (based_on_version);

CREATE INDEX match_form_versions_created_by ON public.match_form_versions USING btree (created_by);

CREATE UNIQUE INDEX match_form_versions_number ON public.match_form_versions USING btree (team_number, season, version) WHERE (version IS NOT NULL);

CREATE UNIQUE INDEX match_form_versions_one_draft ON public.match_form_versions USING btree (team_number, season) WHERE (status = 'draft'::text);

CREATE INDEX match_form_versions_published_by ON public.match_form_versions USING btree (published_by);

CREATE INDEX meeting_rsvps_team_number_idx ON public.meeting_rsvps USING btree (team_number);

CREATE INDEX meeting_rsvps_user_id_idx ON public.meeting_rsvps USING btree (user_id);

CREATE INDEX meetings_auto_close_pending_idx ON public.meetings USING btree (ends_at) WHERE (auto_close_at_end AND (closed_at IS NULL));

CREATE UNIQUE INDEX meetings_open_day ON public.meetings USING btree (team_number, starts_at) WHERE (kind = 'open'::text);

CREATE UNIQUE INDEX membership_history_one_open ON public.membership_history USING btree (user_id, team_number) WHERE (left_at IS NULL);

CREATE INDEX membership_history_team_idx ON public.membership_history USING btree (team_number, user_id) WHERE team_visible;

CREATE INDEX membership_history_user_idx ON public.membership_history USING btree (user_id);

CREATE INDEX message_archive_archived ON public.message_archive USING btree (archived_at);

CREATE INDEX message_archive_attachment_idx ON public.message_archive USING btree (attachment_id) WHERE (attachment_id IS NOT NULL);

CREATE INDEX message_archive_message ON public.message_archive USING btree (message_id);

CREATE UNIQUE INDEX message_archive_one_unsend ON public.message_archive USING btree (message_id) WHERE (kind = 'unsent'::text);

CREATE INDEX message_archive_team_archived ON public.message_archive USING btree (team_number, archived_at DESC);

CREATE INDEX message_reactions_message_idx ON public.message_reactions USING btree (message_id);

CREATE INDEX messages_attachment_idx ON public.messages USING btree (attachment_id) WHERE (attachment_id IS NOT NULL);

CREATE INDEX messages_channel_created ON public.messages USING btree (channel_id, created_at);

CREATE INDEX messages_reply_to_id_idx ON public.messages USING btree (reply_to_id) WHERE (reply_to_id IS NOT NULL);

CREATE INDEX notifications_user_team_idx ON public.notifications USING btree (user_id, team_number);

CREATE INDEX parent_contacts_student_idx ON public.parent_contacts USING btree (student_user_id);

CREATE INDEX parent_contacts_team_idx ON public.parent_contacts USING btree (team_number);

CREATE UNIQUE INDEX parent_contacts_unassigned_unique ON public.parent_contacts USING btree (team_number, parent_email) WHERE (student_user_id IS NULL);

CREATE UNIQUE INDEX parent_contacts_unsubscribe_token_idx ON public.parent_contacts USING btree (unsubscribe_token);

CREATE INDEX part_requests_project_id_idx ON public.part_requests USING btree (project_id);

CREATE INDEX part_requests_team_number_idx ON public.part_requests USING btree (team_number);

CREATE INDEX pit_form_config_updated_by ON public.pit_form_config USING btree (updated_by);

CREATE INDEX pit_scouting_created_by ON public.pit_scouting USING btree (created_by);

CREATE INDEX pit_scouting_updated_by ON public.pit_scouting USING btree (updated_by);

CREATE INDEX poll_votes_poll_id_idx ON public.poll_votes USING btree (poll_id);

CREATE INDEX polls_announcement_id_idx ON public.polls USING btree (announcement_id);

CREATE INDEX polls_channel_id_idx ON public.polls USING btree (channel_id);

CREATE INDEX polls_message_id_idx ON public.polls USING btree (message_id) WHERE (message_id IS NOT NULL);

CREATE UNIQUE INDEX polls_one_per_announcement_idx ON public.polls USING btree (announcement_id) WHERE (announcement_id IS NOT NULL);

CREATE INDEX profiles_primary_sub_team_id_idx ON public.profiles USING btree (primary_sub_team_id);

CREATE UNIQUE INDEX profiles_username_unique ON public.profiles USING btree (username) WHERE (username IS NOT NULL);

CREATE INDEX project_links_project_id_idx ON public.project_links USING btree (project_id);

CREATE INDEX project_tasks_assignee_id_idx ON public.project_tasks USING btree (assignee_id);

CREATE INDEX project_tasks_project_id_idx ON public.project_tasks USING btree (project_id);

CREATE INDEX projects_sub_team_id_idx ON public.projects USING btree (sub_team_id);

CREATE INDEX projects_team_number_idx ON public.projects USING btree (team_number);

CREATE INDEX safety_flags_source_idx ON public.safety_flags USING btree (source_id);

CREATE INDEX safety_flags_team_idx ON public.safety_flags USING btree (team_number, status, created_at DESC);

CREATE INDEX scheduled_calls_called_at ON public.scheduled_calls USING btree (called_at);

CREATE INDEX scheduled_calls_open ON public.scheduled_calls USING btree (called_at) WHERE ((status_code IS NULL) AND (error IS NULL));

CREATE INDEX scout_form_config_updated_by ON public.scout_form_config USING btree (updated_by);

CREATE INDEX scouting_assignments_scout_id ON public.scouting_assignments USING btree (scout_id);

CREATE INDEX scouting_entries_form_version ON public.scouting_entries USING btree (form_version_id);

CREATE INDEX scouting_entries_scout_id ON public.scouting_entries USING btree (scout_id);

CREATE INDEX season_archive_team_archived_idx ON public.season_archive USING btree (team_number, archived_at DESC);

CREATE INDEX signins_location ON public.signins USING btree (location_id) WHERE (location_id IS NOT NULL);

CREATE INDEX signins_needs_review ON public.signins USING btree (meeting_id) WHERE needs_review;

CREATE UNIQUE INDEX signins_one_open_session ON public.signins USING btree (meeting_id, user_id) WHERE (clock_out_at IS NULL);

CREATE INDEX signins_sub_team_id_idx ON public.signins USING btree (sub_team_id);

CREATE INDEX sub_team_links_sub_team_id_idx ON public.sub_team_links USING btree (sub_team_id);

CREATE INDEX sub_team_members_team_number_idx ON public.sub_team_members USING btree (team_number);

CREATE INDEX sub_team_members_user_id_idx ON public.sub_team_members USING btree (user_id);

CREATE UNIQUE INDEX sub_teams_one_general_per_team ON public.sub_teams USING btree (team_number) WHERE is_general;

CREATE INDEX sub_teams_team_number_idx ON public.sub_teams USING btree (team_number);

CREATE INDEX task_comments_task_id_idx ON public.task_comments USING btree (task_id);

CREATE INDEX team_exports_team_idx ON public.team_exports USING btree (team_number, created_at DESC);

CREATE UNIQUE INDEX team_locations_active_name ON public.team_locations USING btree (team_number, lower(btrim(name))) WHERE (archived_at IS NULL);

CREATE INDEX team_locations_team ON public.team_locations USING btree (team_number, sort);

CREATE INDEX team_members_mentor_offered_by ON public.team_members USING btree (mentor_offered_by) WHERE (mentor_offered_by IS NOT NULL);

CREATE UNIQUE INDEX team_members_one_admin_per_team ON public.team_members USING btree (team_number) WHERE (role = 'team_admin'::public.team_role);

CREATE UNIQUE INDEX team_members_one_backup_per_team ON public.team_members USING btree (team_number) WHERE is_backup_admin;

CREATE UNIQUE INDEX team_members_one_team_per_user ON public.team_members USING btree (user_id);

CREATE INDEX team_strategic_notes_updated_by ON public.team_strategic_notes USING btree (updated_by);

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.ai_summaries FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.announcements FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.budget_categories FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.budget_expenses FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.budget_funding FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.budget_funding_categories FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.build_log_comments FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.build_log_entries FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.build_log_likes FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.channel_members FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.channels FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.day_plan_blocks FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.day_plan_people FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.hour_adjustments FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.idea_cards FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.idea_comments FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.idea_links FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.idea_members FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.idea_todos FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.inventory_items FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.invite_links FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.join_codes FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.meeting_codes FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.meeting_notes FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.meeting_rsvps FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.message_reactions FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.messages FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.our_robot FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.parent_contacts FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.part_requests FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.picklists FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.pit_form_config FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.pit_scouting FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.poll_votes FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.polls FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.project_links FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.project_tasks FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.safety_contacts FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.safety_flags FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.safety_outside_contacts FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.scout_form_config FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.scouting_assignments FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.scouting_entries FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.season_archive FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.signins FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.sub_team_links FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.sub_team_members FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.sub_teams FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.task_comments FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.team_files FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.team_locations FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.team_modules FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a00_current_member BEFORE INSERT OR DELETE OR UPDATE ON public.team_strategic_notes FOR EACH ROW EXECUTE FUNCTION public.guard_current_member();

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.announcements FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('body');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.budget_categories FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('name', 'position');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.budget_expenses FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('amount', 'category_id', 'note');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.budget_funding FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('amount', 'category_id', 'note');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.budget_funding_categories FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('name', 'position');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.build_log_entries FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('title', 'body');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.channel_members FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('permission');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.day_plan_blocks FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('day', 'starts_at', 'ends_at', 'grp', 'title', 'location', 'note', 'updated_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.hour_adjustments FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('status', 'decided_by', 'decided_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.idea_cards FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('name', 'notes');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.idea_comments FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('body', 'deleted');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.idea_todos FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('title', 'status', 'position');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.inventory_items FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('name', 'quantity', 'cost', 'link', 'notes', 'updated_by', 'updated_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.join_codes FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('active');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.meeting_codes FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('active');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.meeting_notes FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('author_id', 'body');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.meeting_rsvps FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('response', 'note', 'updated_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('title', 'starts_at', 'ends_at', 'recurrence_rule', 'season', 'closed_at', 'started_at', 'rsvp_enabled', 'rsvp_closes_at', 'auto_close_at_end');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.messages FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('body', 'edited', 'deleted');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.notification_prefs FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('prefs');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('read_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.our_robot FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('data', 'photos', 'updated_by', 'updated_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.parent_contacts FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('child_name', 'parent_email', 'student_user_id', 'notify_announcements', 'notify_meetings', 'notify_competition', 'updated_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.part_requests FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('title', 'item_name', 'quantity', 'estimated_cost', 'reason', 'link', 'note', 'status', 'resolved_by', 'resolved_note', 'updated_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.picklists FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('entries', 'updated_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.pit_form_config FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('page_title', 'questions', 'updated_by', 'updated_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.pit_scouting FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('data', 'photos', 'created_by', 'updated_by', 'updated_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.poll_votes FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('selected_options', 'updated_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.polls FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('closes_at', 'closed_by');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('display_name', 'first_name', 'last_name', 'username', 'avatar_url', 'timezone_override', 'primary_sub_team_id');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.project_links FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('url', 'label');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.project_tasks FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('title', 'description', 'assignee_id', 'due_date', 'status', 'priority', 'position', 'updated_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('title', 'description', 'status', 'sub_team_id', 'start_date', 'end_date', 'position', 'updated_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.safety_flags FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('status', 'note');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.scout_form_config FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('hidden_questions', 'custom_questions', 'updated_by', 'updated_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.scouting_assignments FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('status');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.scouting_entries FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('data');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.signins FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('clock_out_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.sub_team_links FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('url', 'label');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.sub_teams FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('name', 'color');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.team_locations FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('name', 'sort', 'archived_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.team_strategic_notes FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('strength', 'weakness', 'issues', 'compatibility', 'notes', 'custom_answers', 'updated_by', 'updated_at');

CREATE TRIGGER a0_client_columns BEFORE UPDATE ON public.teams FOR EACH ROW EXECUTE FUNCTION public.enforce_client_columns('bio', 'links', 'socials');

CREATE TRIGGER a0_student_notices BEFORE INSERT ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.drop_student_notice_when_off();

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.ai_summaries FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'scouting.pick_board');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.announcements FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'chat.announcements');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.budget_categories FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'budget');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.budget_expenses FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'budget');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.budget_funding FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'budget');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.budget_funding_categories FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'budget');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.build_log_comment_votes FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('build_comment', 'build_log');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.build_log_comments FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('build_entry', 'build_log');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.build_log_entries FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'build_log');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.build_log_likes FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('build_entry', 'build_log');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.channel_members FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('channel');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.channels FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('chat_channel');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.day_plan_blocks FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'scouting.match_day');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.day_plan_people FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'scouting.match_day');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.hour_adjustments FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'hours');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.idea_cards FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'ideas');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.idea_comments FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('idea_card', 'ideas');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.idea_links FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('idea_card', 'ideas');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.idea_members FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'ideas');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.idea_todos FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'ideas');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.inventory_items FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'inventory');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.kiosk_sessions FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'hours');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.match_form_versions FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'scouting.match_form');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.meeting_rsvps FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'rsvps');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.message_reactions FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('message');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('channel');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.our_robot FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'scouting.pit_scout');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.parent_contacts FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'parents');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.part_requests FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'projects');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.picklists FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'scouting.pick_board');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.pit_form_config FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'scouting.pit_scout');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.pit_scouting FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'scouting.pit_scout');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.poll_votes FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('poll_vote');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.polls FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('poll');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.project_links FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('project', 'projects');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.project_tasks FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('project', 'projects');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.projects FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'projects');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.scout_form_config FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'scouting.scout,scouting.pit_scout,scouting.pit_data');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.scouting_assignments FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'scouting.assignments');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.scouting_entries FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'scouting.scout');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.signins FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('meeting', 'hours');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.task_comments FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('task', 'projects');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.team_files FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team_file');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.team_locations FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'hours');

CREATE TRIGGER a1_module_off BEFORE INSERT ON public.team_strategic_notes FOR EACH ROW EXECUTE FUNCTION public.refuse_when_module_off('team', 'scouting.scout,scouting.pit_scout,scouting.pit_data');

CREATE TRIGGER a1_module_off_update BEFORE UPDATE ON public.match_form_versions FOR EACH ROW EXECUTE FUNCTION public.refuse_form_change_when_off();

CREATE TRIGGER a1_unsend_is_final BEFORE UPDATE OF deleted ON public.messages FOR EACH ROW EXECUTE FUNCTION public.unsend_is_final();

CREATE TRIGGER a2_keep_archived_file BEFORE DELETE ON public.team_files FOR EACH ROW EXECUTE FUNCTION public.keep_archived_file();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.ai_overview_requests FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.ai_summaries FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.announcements FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.auditor_invites FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.budget_categories FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.budget_expenses FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.budget_funding FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.budget_funding_categories FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.build_log_comment_votes FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.build_log_comments FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.build_log_entries FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.build_log_likes FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.channel_members FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.channels FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.day_plan_blocks FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.day_plan_people FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.event_replays FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.hour_adjustments FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.idea_cards FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.idea_comments FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.idea_links FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.idea_members FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.idea_todos FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.inventory_items FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.join_codes FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.kiosk_sessions FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.match_form_versions FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.meeting_codes FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.meeting_notes FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.meeting_rsvps FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.message_archive FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.message_reactions FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.messages FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.our_robot FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.parent_contacts FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.part_requests FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.picklists FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.pit_form_config FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.pit_scouting FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.poll_votes FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.polls FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.project_links FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.project_tasks FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.safety_contacts FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.safety_flags FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.safety_outside_contacts FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.scout_form_config FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.scouting_assignments FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.scouting_entries FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.season_archive FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.signins FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.sub_team_links FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.sub_team_members FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.sub_teams FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.task_comments FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.team_auditors FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.team_files FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.team_kiosk_settings FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.team_locations FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.team_modules FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.team_open_kiosk_settings FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.team_setup_state FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER aa_orphan_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.team_strategic_notes FOR EACH ROW EXECUTE FUNCTION public.guard_orphaned_team();

CREATE TRIGGER announcement_notify AFTER INSERT ON public.announcements FOR EACH ROW EXECUTE FUNCTION public.notify_team_on_announcement();

CREATE TRIGGER board_comments_force_pending BEFORE INSERT ON public.board_comments FOR EACH ROW EXECUTE FUNCTION public.force_pending_on_insert();

CREATE TRIGGER board_posts_force_pending BEFORE INSERT ON public.board_posts FOR EACH ROW EXECUTE FUNCTION public.force_pending_on_insert();

CREATE TRIGGER build_log_comment_reply_count AFTER INSERT OR DELETE ON public.build_log_comments FOR EACH ROW EXECUTE FUNCTION public.maintain_build_log_comment_reply_count();

CREATE TRIGGER build_log_comment_votes_count AFTER INSERT OR DELETE OR UPDATE ON public.build_log_comment_votes FOR EACH ROW EXECUTE FUNCTION public.maintain_build_log_comment_vote_count();

CREATE TRIGGER build_log_comments_force_pending BEFORE INSERT ON public.build_log_comments FOR EACH ROW EXECUTE FUNCTION public.force_pending_on_insert();

CREATE TRIGGER build_log_comments_maintain_count AFTER INSERT OR DELETE OR UPDATE ON public.build_log_comments FOR EACH ROW EXECUTE FUNCTION public.maintain_build_log_comment_count();

CREATE TRIGGER build_log_entries_set_snapshots BEFORE INSERT OR UPDATE ON public.build_log_entries FOR EACH ROW EXECUTE FUNCTION public.set_build_log_snapshots();

CREATE TRIGGER build_log_force_pending BEFORE INSERT ON public.build_log_entries FOR EACH ROW EXECUTE FUNCTION public.force_pending_on_insert();

CREATE TRIGGER build_log_likes_maintain_count AFTER INSERT OR DELETE ON public.build_log_likes FOR EACH ROW EXECUTE FUNCTION public.maintain_build_log_like_count();

CREATE TRIGGER channel_members_no_mentors BEFORE INSERT ON public.channel_members FOR EACH ROW EXECUTE FUNCTION public.block_mentor_in_channel_members();

CREATE TRIGGER comments_maintain_count AFTER INSERT OR DELETE ON public.board_comments FOR EACH ROW EXECUTE FUNCTION public.maintain_comment_count();

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF body ON public.announcements FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('body');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF name ON public.budget_categories FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('name');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF note ON public.budget_expenses FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('note');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF note ON public.budget_funding FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('note');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF name ON public.budget_funding_categories FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('name');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF body ON public.build_log_comments FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('body');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF title, body ON public.build_log_entries FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('title', 'body');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF name ON public.channels FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('name');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF title, location, note ON public.day_plan_blocks FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('title', 'location', 'note');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF reason ON public.hour_adjustments FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('reason');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF name, notes ON public.idea_cards FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('name', 'notes');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF body ON public.idea_comments FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('body');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF label ON public.idea_links FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('label');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF title ON public.idea_todos FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('title');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF name, notes ON public.inventory_items FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('name', 'notes');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF form_text ON public.match_form_versions FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('form_text');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF body ON public.meeting_notes FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('body');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF note ON public.meeting_rsvps FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('note');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF title ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('title');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF body ON public.messages FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('body');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF data ON public.our_robot FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('data');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF child_name ON public.parent_contacts FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('child_name');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF title, item_name, reason, note, resolved_note ON public.part_requests FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('title', 'item_name', 'reason', 'note', 'resolved_note');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF entries ON public.picklists FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('entries');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF page_title, questions ON public.pit_form_config FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('page_title', 'questions');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF data ON public.pit_scouting FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('data');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF question, options ON public.polls FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('question', 'options');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF display_name, first_name, last_name, username ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('display_name', 'first_name', 'last_name', 'username');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF label ON public.project_links FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('label');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF title, description ON public.project_tasks FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('title', 'description');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF title, description ON public.projects FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('title', 'description');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF custom_questions ON public.scout_form_config FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('custom_questions');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF data ON public.scouting_entries FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('data');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF title ON public.season_archive FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('title');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF label ON public.sub_team_links FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('label');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF name ON public.sub_teams FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('name');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF body ON public.task_comments FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('body');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF title, filename ON public.team_files FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('title', 'filename');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF name ON public.team_locations FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('name');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF strength, weakness, issues, compatibility, notes, custom_answers ON public.team_strategic_notes FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('strength', 'weakness', 'issues', 'compatibility', 'notes', 'custom_answers');

CREATE TRIGGER content_keywords_check BEFORE INSERT OR UPDATE OF bio ON public.teams FOR EACH ROW EXECUTE FUNCTION public.check_content_keywords('bio');

CREATE TRIGGER d0_archive_channel_messages BEFORE DELETE ON public.channels FOR EACH ROW EXECUTE FUNCTION public.archive_channel_messages();

CREATE TRIGGER d0_archive_message_change BEFORE UPDATE OF deleted, body ON public.messages FOR EACH ROW EXECUTE FUNCTION public.archive_message_change();

CREATE TRIGGER day_plan_member_removed AFTER DELETE ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.day_plan_member_removed();

CREATE TRIGGER day_plan_people_check BEFORE INSERT ON public.day_plan_people FOR EACH ROW EXECUTE FUNCTION public.day_plan_people_check();

CREATE TRIGGER event_replay_internal_only BEFORE INSERT OR UPDATE ON public.event_replays FOR EACH ROW EXECUTE FUNCTION public.event_replay_internal_only();

CREATE TRIGGER ha_audit AFTER INSERT OR UPDATE ON public.hour_adjustments FOR EACH ROW EXECUTE FUNCTION public.log_hour_adjustment();

CREATE TRIGGER ha_lock_decided BEFORE UPDATE ON public.hour_adjustments FOR EACH ROW EXECUTE FUNCTION public.lock_decided_hour_adjustment();

CREATE TRIGGER hour_adjustments_notify AFTER UPDATE ON public.hour_adjustments FOR EACH ROW EXECUTE FUNCTION public.notify_hours_decided();

CREATE TRIGGER idea_cards_immutability BEFORE UPDATE ON public.idea_cards FOR EACH ROW EXECUTE FUNCTION public.protect_idea_card_columns();

CREATE TRIGGER idea_comments_maintain_count AFTER INSERT OR DELETE OR UPDATE ON public.idea_comments FOR EACH ROW EXECUTE FUNCTION public.maintain_idea_comment_count();

CREATE TRIGGER idea_links_maintain_count AFTER INSERT OR DELETE ON public.idea_links FOR EACH ROW EXECUTE FUNCTION public.maintain_idea_link_count();

CREATE TRIGGER idea_members_no_mentors BEFORE INSERT ON public.idea_members FOR EACH ROW EXECUTE FUNCTION public.block_mentor_in_idea_members();

CREATE TRIGGER inventory_items_set_updated_at BEFORE UPDATE ON public.inventory_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER invite_links_cap BEFORE INSERT ON public.invite_links FOR EACH ROW EXECUTE FUNCTION public.enforce_invite_link_cap();

CREATE TRIGGER kiosk_location_check BEFORE INSERT OR UPDATE OF location_id ON public.kiosk_sessions FOR EACH ROW EXECUTE FUNCTION public.kiosk_location_check();

CREATE TRIGGER kiosk_mode_check BEFORE INSERT ON public.kiosk_sessions FOR EACH ROW EXECUTE FUNCTION public.kiosk_mode_check();

CREATE TRIGGER match_form_versions_guard BEFORE DELETE OR UPDATE ON public.match_form_versions FOR EACH ROW EXECUTE FUNCTION public.match_form_versions_guard();

CREATE TRIGGER meeting_auto_close AFTER UPDATE OF closed_at ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.auto_close_signins();

CREATE TRIGGER meeting_closed_at_immutable BEFORE UPDATE ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.protect_meeting_closed_at();

CREATE TRIGGER meeting_notify AFTER INSERT ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.notify_team_on_meeting();

CREATE TRIGGER meeting_rsvps_set_updated_at BEFORE UPDATE ON public.meeting_rsvps FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER messages_clear_reactions_on_unsend AFTER UPDATE OF deleted ON public.messages FOR EACH ROW EXECUTE FUNCTION public.clear_reactions_on_unsend();

CREATE TRIGGER on_message_unsend AFTER UPDATE OF deleted ON public.messages FOR EACH ROW WHEN (((new.deleted = true) AND (old.deleted = false))) EXECUTE FUNCTION public.audit_message_unsend();

CREATE TRIGGER our_robot_set_updated_at BEFORE UPDATE ON public.our_robot FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER parent_contacts_set_updated_at BEFORE UPDATE ON public.parent_contacts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER part_requests_set_project_snapshot BEFORE INSERT OR UPDATE ON public.part_requests FOR EACH ROW EXECUTE FUNCTION public.set_part_request_project_snapshot();

CREATE TRIGGER part_requests_set_updated_at BEFORE UPDATE ON public.part_requests FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER pit_form_config_set_updated_at BEFORE UPDATE ON public.pit_form_config FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER pit_scouting_set_updated_at BEFORE UPDATE ON public.pit_scouting FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER poll_votes_delete_emptied AFTER UPDATE OF selected_options ON public.poll_votes FOR EACH ROW WHEN ((jsonb_array_length(new.selected_options) = 0)) EXECUTE FUNCTION public.poll_vote_delete_emptied();

CREATE TRIGGER poll_votes_set_updated_at BEFORE UPDATE ON public.poll_votes FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER poll_votes_skip_empty_insert BEFORE INSERT ON public.poll_votes FOR EACH ROW EXECUTE FUNCTION public.poll_vote_skip_empty_insert();

CREATE TRIGGER polls_protect_content BEFORE UPDATE ON public.polls FOR EACH ROW EXECUTE FUNCTION public.protect_poll_content();

CREATE TRIGGER profile_age_verified_at_immutable BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.protect_profile_age_verified_at();

CREATE TRIGGER profile_invite_redemptions_immutable BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.protect_invite_redemptions_count();

CREATE TRIGGER profile_is_admin_immutable BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.protect_profile_is_admin();

CREATE TRIGGER project_added_notify AFTER INSERT ON public.projects FOR EACH ROW EXECUTE FUNCTION public.notify_project_added();

CREATE TRIGGER project_status_changed_notify AFTER UPDATE ON public.projects FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.notify_project_status_changed();

CREATE TRIGGER project_tasks_member_guard BEFORE UPDATE ON public.project_tasks FOR EACH ROW EXECUTE FUNCTION public.guard_task_member_update();

CREATE TRIGGER project_tasks_set_updated_at BEFORE UPDATE ON public.project_tasks FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER projects_clear_build_log_ref AFTER DELETE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.clear_build_log_project_ref();

CREATE TRIGGER projects_set_updated_at BEFORE UPDATE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER protect_general_sub_team_trigger BEFORE DELETE OR UPDATE ON public.sub_teams FOR EACH ROW EXECUTE FUNCTION public.protect_general_sub_team();

CREATE TRIGGER safety_contacts_guard BEFORE INSERT ON public.safety_contacts FOR EACH ROW EXECUTE FUNCTION public.guard_safety_contact();

CREATE TRIGGER safety_contacts_removed_audit AFTER DELETE ON public.safety_contacts FOR EACH ROW EXECUTE FUNCTION public.audit_safety_contact_removed();

CREATE TRIGGER safety_flags_alert_now AFTER INSERT ON public.safety_flags FOR EACH ROW EXECUTE FUNCTION public.safety_alert_now();

CREATE TRIGGER safety_flags_update_guard BEFORE UPDATE ON public.safety_flags FOR EACH ROW EXECUTE FUNCTION public.guard_safety_flag_update();

CREATE TRIGGER safety_outside_contacts_guard BEFORE INSERT ON public.safety_outside_contacts FOR EACH ROW EXECUTE FUNCTION public.guard_safety_outside_contact();

CREATE TRIGGER safety_outside_contacts_removed_audit AFTER DELETE ON public.safety_outside_contacts FOR EACH ROW EXECUTE FUNCTION public.audit_safety_contact_removed();

CREATE TRIGGER scout_form_config_set_updated_at BEFORE UPDATE ON public.scout_form_config FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER scouting_assignments_notify AFTER INSERT ON public.scouting_assignments FOR EACH ROW EXECUTE FUNCTION public.notify_scout_assigned();

CREATE TRIGGER scouting_assignments_scout_dismiss_guard BEFORE UPDATE ON public.scouting_assignments FOR EACH ROW EXECUTE FUNCTION public.enforce_assignment_scout_dismiss();

CREATE TRIGGER scouting_entries_form_version_check BEFORE INSERT OR UPDATE OF form_version_id ON public.scouting_entries FOR EACH ROW EXECUTE FUNCTION public.scouting_entries_form_version_check();

CREATE TRIGGER scouting_entries_identity_lock BEFORE UPDATE ON public.scouting_entries FOR EACH ROW EXECUTE FUNCTION public.scouting_entries_lock_identity();

CREATE TRIGGER signin_immutability BEFORE INSERT OR UPDATE ON public.signins FOR EACH ROW EXECUTE FUNCTION public.protect_signin_columns();

CREATE TRIGGER signin_location_fill BEFORE INSERT OR UPDATE OF location_id ON public.signins FOR EACH ROW EXECUTE FUNCTION public.signin_location_fill();

CREATE TRIGGER signin_open_hours_exclusive BEFORE INSERT ON public.signins FOR EACH ROW EXECUTE FUNCTION public.signin_open_hours_exclusive();

CREATE TRIGGER signin_review_on_fix BEFORE UPDATE OF clock_in_at, clock_out_at ON public.signins FOR EACH ROW EXECUTE FUNCTION public.signin_review_on_fix();

CREATE TRIGGER signin_review_phone_close BEFORE UPDATE OF clock_out_at ON public.signins FOR EACH ROW EXECUTE FUNCTION public.signin_flag_phone_close();

CREATE TRIGGER sub_team_members_added_notify AFTER INSERT ON public.sub_team_members FOR EACH ROW EXECUTE FUNCTION public.notify_added_to_sub_team();

CREATE TRIGGER sub_team_members_removed_notify AFTER DELETE ON public.sub_team_members FOR EACH ROW EXECUTE FUNCTION public.notify_removed_from_sub_team();

CREATE TRIGGER sync_general_membership_on_change_trigger AFTER DELETE OR UPDATE ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.sync_general_membership_on_change();

CREATE TRIGGER task_added_notify AFTER INSERT ON public.project_tasks FOR EACH ROW EXECUTE FUNCTION public.notify_task_added();

CREATE TRIGGER team_auditor_removed_schedule_deletion AFTER DELETE ON public.team_auditors FOR EACH ROW EXECUTE FUNCTION public.schedule_auditor_account_deletion();

CREATE TRIGGER team_auditors_guard BEFORE INSERT ON public.team_auditors FOR EACH ROW EXECUTE FUNCTION public.guard_team_auditor();

CREATE TRIGGER team_claim_declined_schedule_deletion AFTER UPDATE OF status ON public.team_claims FOR EACH ROW EXECUTE FUNCTION public.schedule_deletion_on_claim_declined();

CREATE TRIGGER team_claims_refuse_internal BEFORE INSERT OR UPDATE OF team_number ON public.team_claims FOR EACH ROW EXECUTE FUNCTION public.refuse_internal_team_claim();

CREATE TRIGGER team_claims_review_fields_immutable BEFORE UPDATE ON public.team_claims FOR EACH ROW EXECUTE FUNCTION public.protect_claim_review_fields();

CREATE TRIGGER team_locations_limit BEFORE INSERT OR UPDATE OF archived_at ON public.team_locations FOR EACH ROW EXECUTE FUNCTION public.team_locations_limit();

CREATE TRIGGER team_member_insert_channel AFTER INSERT ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.on_team_member_insert();

CREATE TRIGGER team_member_joined_cancel_deletion AFTER INSERT ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.cancel_account_deletion_on_join();

CREATE TRIGGER team_member_removed_cleanup AFTER DELETE ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.cleanup_on_team_member_removed();

CREATE TRIGGER team_member_removed_schedule_deletion AFTER DELETE ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.schedule_teamless_account_deletion();

CREATE TRIGGER team_member_role_change_channel AFTER UPDATE OF role ON public.team_members FOR EACH ROW WHEN ((old.role IS DISTINCT FROM new.role)) EXECUTE FUNCTION public.on_team_member_role_change();

CREATE TRIGGER team_members_access_immutable BEFORE UPDATE ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.guard_team_member_access();

CREATE TRIGGER team_members_admin_delete_protect BEFORE DELETE ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.protect_team_admin_row();

CREATE TRIGGER team_members_clear_student_lead BEFORE UPDATE OF role ON public.team_members FOR EACH ROW WHEN ((old.role IS DISTINCT FROM new.role)) EXECUTE FUNCTION public.clear_student_lead_on_role_change();

CREATE TRIGGER team_members_history AFTER INSERT OR DELETE OR UPDATE OF role ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.record_membership_history();

CREATE TRIGGER team_members_not_auditor BEFORE INSERT ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.guard_member_not_auditor();

CREATE TRIGGER team_members_permissions_changed_notify AFTER UPDATE ON public.team_members FOR EACH ROW WHEN (((old.role = new.role) AND ((old.perm_manage_schedule IS DISTINCT FROM new.perm_manage_schedule) OR (old.perm_manage_projects_scouting IS DISTINCT FROM new.perm_manage_projects_scouting) OR (old.perm_manage_roster IS DISTINCT FROM new.perm_manage_roster) OR (old.perm_budget IS DISTINCT FROM new.perm_budget) OR (old.perm_message_parents IS DISTINCT FROM new.perm_message_parents) OR (old.is_backup_admin IS DISTINCT FROM new.is_backup_admin)))) EXECUTE FUNCTION public.notify_permissions_changed();

CREATE TRIGGER team_members_role_changed_notify AFTER UPDATE ON public.team_members FOR EACH ROW WHEN ((old.role IS DISTINCT FROM new.role)) EXECUTE FUNCTION public.notify_role_changed();

CREATE TRIGGER team_members_role_model_perms BEFORE INSERT OR UPDATE ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.team_member_role_model_perms();

CREATE TRIGGER team_orphan_check AFTER DELETE ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.check_orphan();

CREATE TRIGGER team_reclaimed_activate AFTER INSERT ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.activate_reclaimed_team();

CREATE TRIGGER team_strategic_notes_set_updated_at BEFORE UPDATE ON public.team_strategic_notes FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER teams_contract_end_immutable BEFORE UPDATE ON public.teams FOR EACH ROW EXECUTE FUNCTION public.protect_contract_end_date();

CREATE TRIGGER teams_reset_hides_history AFTER UPDATE OF status ON public.teams FOR EACH ROW EXECUTE FUNCTION public.hide_history_on_team_reset();

CREATE TRIGGER teams_timezone_from_location BEFORE INSERT OR UPDATE OF city, state_prov, country, timezone ON public.teams FOR EACH ROW EXECUTE FUNCTION public.teams_timezone_from_location();

CREATE TRIGGER user_content_tombstone BEFORE DELETE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.tombstone_user_content();

CREATE TRIGGER zz_realtime_broadcast AFTER INSERT OR DELETE OR UPDATE ON public.announcements FOR EACH ROW EXECUTE FUNCTION public.realtime_broadcast_change();

CREATE TRIGGER zz_realtime_broadcast AFTER INSERT OR DELETE OR UPDATE ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.realtime_broadcast_change();

CREATE TRIGGER zz_realtime_broadcast AFTER INSERT OR DELETE OR UPDATE ON public.message_reactions FOR EACH ROW EXECUTE FUNCTION public.realtime_broadcast_change();

CREATE TRIGGER zz_realtime_broadcast AFTER INSERT OR DELETE OR UPDATE ON public.messages FOR EACH ROW EXECUTE FUNCTION public.realtime_broadcast_change();

CREATE TRIGGER zz_realtime_broadcast AFTER INSERT OR DELETE OR UPDATE ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.realtime_broadcast_change();

CREATE TRIGGER zz_realtime_broadcast AFTER INSERT OR DELETE OR UPDATE ON public.poll_votes FOR EACH ROW EXECUTE FUNCTION public.realtime_broadcast_change();

CREATE TRIGGER zz_realtime_broadcast AFTER INSERT OR DELETE OR UPDATE ON public.polls FOR EACH ROW EXECUTE FUNCTION public.realtime_broadcast_change();

ALTER TABLE ONLY public.account_deletion_schedule
    ADD CONSTRAINT account_deletion_schedule_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_overview_requests
    ADD CONSTRAINT ai_overview_requests_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_summaries
    ADD CONSTRAINT ai_summaries_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_team_overviews
    ADD CONSTRAINT ai_team_overviews_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.announcement_dismissals
    ADD CONSTRAINT announcement_dismissals_announcement_id_fkey FOREIGN KEY (announcement_id) REFERENCES public.announcements(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.announcement_dismissals
    ADD CONSTRAINT announcement_dismissals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.announcements
    ADD CONSTRAINT announcements_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.announcements
    ADD CONSTRAINT announcements_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.attendance_pins
    ADD CONSTRAINT attendance_pins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.auditor_invite_attempts
    ADD CONSTRAINT auditor_invite_attempts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.auditor_invites
    ADD CONSTRAINT auditor_invites_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.auditor_invites
    ADD CONSTRAINT auditor_invites_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.auditor_invites
    ADD CONSTRAINT auditor_invites_used_by_fkey FOREIGN KEY (used_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.blocks_mutes
    ADD CONSTRAINT blocks_mutes_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.blocks_mutes
    ADD CONSTRAINT blocks_mutes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.board_comment_votes
    ADD CONSTRAINT board_comment_votes_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES public.board_comments(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.board_comment_votes
    ADD CONSTRAINT board_comment_votes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.board_comments
    ADD CONSTRAINT board_comments_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.board_comments
    ADD CONSTRAINT board_comments_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.board_comments(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.board_comments
    ADD CONSTRAINT board_comments_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.board_posts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.board_posts
    ADD CONSTRAINT board_posts_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.budget_categories
    ADD CONSTRAINT budget_categories_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.budget_categories
    ADD CONSTRAINT budget_categories_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.budget_expenses
    ADD CONSTRAINT budget_expenses_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.budget_categories(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.budget_expenses
    ADD CONSTRAINT budget_expenses_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.budget_expenses
    ADD CONSTRAINT budget_expenses_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.budget_funding_categories
    ADD CONSTRAINT budget_funding_categories_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.budget_funding_categories
    ADD CONSTRAINT budget_funding_categories_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.budget_funding
    ADD CONSTRAINT budget_funding_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.budget_funding_categories(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.budget_funding
    ADD CONSTRAINT budget_funding_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.budget_funding
    ADD CONSTRAINT budget_funding_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.build_log_comment_votes
    ADD CONSTRAINT build_log_comment_votes_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES public.build_log_comments(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.build_log_comment_votes
    ADD CONSTRAINT build_log_comment_votes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.build_log_comments
    ADD CONSTRAINT build_log_comments_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.build_log_comments
    ADD CONSTRAINT build_log_comments_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES public.build_log_entries(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.build_log_comments
    ADD CONSTRAINT build_log_comments_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.build_log_comments(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.build_log_entries
    ADD CONSTRAINT build_log_entries_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.build_log_entries
    ADD CONSTRAINT build_log_entries_meeting_id_fkey FOREIGN KEY (meeting_id) REFERENCES public.meetings(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.build_log_entries
    ADD CONSTRAINT build_log_entries_sub_team_id_fkey FOREIGN KEY (sub_team_id) REFERENCES public.sub_teams(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.build_log_entries
    ADD CONSTRAINT build_log_entries_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.build_log_likes
    ADD CONSTRAINT build_log_likes_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES public.build_log_entries(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.build_log_likes
    ADD CONSTRAINT build_log_likes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.channel_members
    ADD CONSTRAINT channel_members_added_by_fkey FOREIGN KEY (added_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.channel_members
    ADD CONSTRAINT channel_members_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES public.channels(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.channel_members
    ADD CONSTRAINT channel_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.channels
    ADD CONSTRAINT channels_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.channels
    ADD CONSTRAINT channels_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.checkin_sends
    ADD CONSTRAINT checkin_sends_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.checkin_tokens
    ADD CONSTRAINT checkin_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.clock_in_attempts
    ADD CONSTRAINT clock_in_attempts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.contract_notices
    ADD CONSTRAINT contract_notices_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.day_plan_blocks
    ADD CONSTRAINT day_plan_blocks_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.day_plan_blocks
    ADD CONSTRAINT day_plan_blocks_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.day_plan_people
    ADD CONSTRAINT day_plan_people_block_id_fkey FOREIGN KEY (block_id) REFERENCES public.day_plan_blocks(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.day_plan_people
    ADD CONSTRAINT day_plan_people_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.day_plan_people
    ADD CONSTRAINT day_plan_people_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.event_replays
    ADD CONSTRAINT event_replays_set_by_fkey FOREIGN KEY (set_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.event_replays
    ADD CONSTRAINT event_replays_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.follows
    ADD CONSTRAINT follows_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.follows
    ADD CONSTRAINT follows_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.hour_adjustments
    ADD CONSTRAINT hour_adjustments_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.hour_adjustments
    ADD CONSTRAINT hour_adjustments_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.hour_adjustments
    ADD CONSTRAINT hour_adjustments_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.hour_adjustments
    ADD CONSTRAINT hour_adjustments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.idea_cards
    ADD CONSTRAINT idea_cards_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.idea_cards
    ADD CONSTRAINT idea_cards_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.idea_comments
    ADD CONSTRAINT idea_comments_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.idea_comments
    ADD CONSTRAINT idea_comments_card_id_fkey FOREIGN KEY (card_id) REFERENCES public.idea_cards(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.idea_links
    ADD CONSTRAINT idea_links_added_by_fkey FOREIGN KEY (added_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.idea_links
    ADD CONSTRAINT idea_links_card_id_fkey FOREIGN KEY (card_id) REFERENCES public.idea_cards(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.idea_members
    ADD CONSTRAINT idea_members_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.idea_members
    ADD CONSTRAINT idea_members_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.idea_members
    ADD CONSTRAINT idea_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.idea_todos
    ADD CONSTRAINT idea_todos_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.idea_todos
    ADD CONSTRAINT idea_todos_idea_id_fkey FOREIGN KEY (idea_id) REFERENCES public.idea_cards(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.idea_todos
    ADD CONSTRAINT idea_todos_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.inventory_items
    ADD CONSTRAINT inventory_items_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.inventory_items
    ADD CONSTRAINT inventory_items_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.inventory_items
    ADD CONSTRAINT inventory_items_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.invite_links
    ADD CONSTRAINT invite_links_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.invite_links
    ADD CONSTRAINT invite_links_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.invite_links
    ADD CONSTRAINT invite_links_used_by_fkey FOREIGN KEY (used_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.invite_referrals
    ADD CONSTRAINT invite_referrals_referrer_id_fkey FOREIGN KEY (referrer_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.join_codes
    ADD CONSTRAINT join_codes_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.kiosk_sessions
    ADD CONSTRAINT kiosk_sessions_ended_by_fkey FOREIGN KEY (ended_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.kiosk_sessions
    ADD CONSTRAINT kiosk_sessions_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.team_locations(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.kiosk_sessions
    ADD CONSTRAINT kiosk_sessions_meeting_id_fkey FOREIGN KEY (meeting_id) REFERENCES public.meetings(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.kiosk_sessions
    ADD CONSTRAINT kiosk_sessions_started_by_fkey FOREIGN KEY (started_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.kiosk_sessions
    ADD CONSTRAINT kiosk_sessions_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.match_form_versions
    ADD CONSTRAINT match_form_versions_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.match_form_versions
    ADD CONSTRAINT match_form_versions_based_on_template_fkey FOREIGN KEY (based_on_template) REFERENCES public.match_form_templates(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.match_form_versions
    ADD CONSTRAINT match_form_versions_based_on_version_fkey FOREIGN KEY (based_on_version) REFERENCES public.match_form_versions(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.match_form_versions
    ADD CONSTRAINT match_form_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.match_form_versions
    ADD CONSTRAINT match_form_versions_published_by_fkey FOREIGN KEY (published_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.match_form_versions
    ADD CONSTRAINT match_form_versions_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.meeting_codes
    ADD CONSTRAINT meeting_codes_generated_by_fkey FOREIGN KEY (generated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.meeting_codes
    ADD CONSTRAINT meeting_codes_meeting_id_fkey FOREIGN KEY (meeting_id) REFERENCES public.meetings(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.meeting_notes
    ADD CONSTRAINT meeting_notes_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.meeting_notes
    ADD CONSTRAINT meeting_notes_meeting_id_fkey FOREIGN KEY (meeting_id) REFERENCES public.meetings(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.meeting_reminders_sent
    ADD CONSTRAINT meeting_reminders_sent_meeting_id_fkey FOREIGN KEY (meeting_id) REFERENCES public.meetings(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.meeting_rsvps
    ADD CONSTRAINT meeting_rsvps_meeting_id_fkey FOREIGN KEY (meeting_id) REFERENCES public.meetings(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.meeting_rsvps
    ADD CONSTRAINT meeting_rsvps_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.meeting_rsvps
    ADD CONSTRAINT meeting_rsvps_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.meetings
    ADD CONSTRAINT meetings_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.meetings
    ADD CONSTRAINT meetings_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.membership_history
    ADD CONSTRAINT membership_history_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.membership_history
    ADD CONSTRAINT membership_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.message_archive
    ADD CONSTRAINT message_archive_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.message_archive
    ADD CONSTRAINT message_archive_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES public.channels(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.message_archive
    ADD CONSTRAINT message_archive_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.message_reactions
    ADD CONSTRAINT message_reactions_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.messages(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.message_reactions
    ADD CONSTRAINT message_reactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_attachment_id_fkey FOREIGN KEY (attachment_id) REFERENCES public.team_files(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES public.channels(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_reply_to_id_fkey FOREIGN KEY (reply_to_id) REFERENCES public.messages(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.notification_prefs
    ADD CONSTRAINT notification_prefs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.orphan_notices
    ADD CONSTRAINT orphan_notices_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.our_robot
    ADD CONSTRAINT our_robot_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.our_robot
    ADD CONSTRAINT our_robot_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.parent_contacts
    ADD CONSTRAINT parent_contacts_added_by_fkey FOREIGN KEY (added_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.parent_contacts
    ADD CONSTRAINT parent_contacts_student_user_id_fkey FOREIGN KEY (student_user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.parent_contacts
    ADD CONSTRAINT parent_contacts_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.part_requests
    ADD CONSTRAINT part_requests_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.part_requests
    ADD CONSTRAINT part_requests_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.part_requests
    ADD CONSTRAINT part_requests_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.part_requests
    ADD CONSTRAINT part_requests_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.picklists
    ADD CONSTRAINT picklists_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.pit_form_config
    ADD CONSTRAINT pit_form_config_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.pit_form_config
    ADD CONSTRAINT pit_form_config_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.pit_scouting
    ADD CONSTRAINT pit_scouting_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.pit_scouting
    ADD CONSTRAINT pit_scouting_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.pit_scouting
    ADD CONSTRAINT pit_scouting_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.poll_votes
    ADD CONSTRAINT poll_votes_poll_id_fkey FOREIGN KEY (poll_id) REFERENCES public.polls(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.poll_votes
    ADD CONSTRAINT poll_votes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.polls
    ADD CONSTRAINT polls_announcement_id_fkey FOREIGN KEY (announcement_id) REFERENCES public.announcements(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.polls
    ADD CONSTRAINT polls_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES public.channels(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.polls
    ADD CONSTRAINT polls_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.polls
    ADD CONSTRAINT polls_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.polls
    ADD CONSTRAINT polls_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.messages(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_primary_sub_team_id_fkey FOREIGN KEY (primary_sub_team_id) REFERENCES public.sub_teams(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.project_links
    ADD CONSTRAINT project_links_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.project_links
    ADD CONSTRAINT project_links_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.project_tasks
    ADD CONSTRAINT project_tasks_assignee_id_fkey FOREIGN KEY (assignee_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.project_tasks
    ADD CONSTRAINT project_tasks_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.project_tasks
    ADD CONSTRAINT project_tasks_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_sub_team_id_fkey FOREIGN KEY (sub_team_id) REFERENCES public.sub_teams(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.safety_contacts
    ADD CONSTRAINT safety_contacts_added_by_fkey FOREIGN KEY (added_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.safety_contacts
    ADD CONSTRAINT safety_contacts_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.safety_contacts
    ADD CONSTRAINT safety_contacts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.safety_flags
    ADD CONSTRAINT safety_flags_handled_by_fkey FOREIGN KEY (handled_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.safety_flags
    ADD CONSTRAINT safety_flags_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.safety_flags
    ADD CONSTRAINT safety_flags_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.safety_outside_contacts
    ADD CONSTRAINT safety_outside_contacts_added_by_fkey FOREIGN KEY (added_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.safety_outside_contacts
    ADD CONSTRAINT safety_outside_contacts_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.safety_reminder_log
    ADD CONSTRAINT safety_reminder_log_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.saved_teams
    ADD CONSTRAINT saved_teams_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.saved_teams
    ADD CONSTRAINT saved_teams_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.scout_form_config
    ADD CONSTRAINT scout_form_config_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.scout_form_config
    ADD CONSTRAINT scout_form_config_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.scout_signing_keys
    ADD CONSTRAINT scout_signing_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.scouting_assignments
    ADD CONSTRAINT scouting_assignments_scout_id_fkey FOREIGN KEY (scout_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.scouting_assignments
    ADD CONSTRAINT scouting_assignments_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.scouting_entries
    ADD CONSTRAINT scouting_entries_form_version_id_fkey FOREIGN KEY (form_version_id) REFERENCES public.match_form_versions(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.scouting_entries
    ADD CONSTRAINT scouting_entries_scout_id_fkey FOREIGN KEY (scout_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.scouting_entries
    ADD CONSTRAINT scouting_entries_season_fkey FOREIGN KEY (season) REFERENCES public.season_configs(season);

ALTER TABLE ONLY public.scouting_entries
    ADD CONSTRAINT scouting_entries_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.season_archive
    ADD CONSTRAINT season_archive_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.signins
    ADD CONSTRAINT signins_adjusted_by_fkey FOREIGN KEY (adjusted_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.signins
    ADD CONSTRAINT signins_clock_out_kiosk_session_id_fkey FOREIGN KEY (clock_out_kiosk_session_id) REFERENCES public.kiosk_sessions(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.signins
    ADD CONSTRAINT signins_kiosk_session_id_fkey FOREIGN KEY (kiosk_session_id) REFERENCES public.kiosk_sessions(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.signins
    ADD CONSTRAINT signins_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.team_locations(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.signins
    ADD CONSTRAINT signins_meeting_id_fkey FOREIGN KEY (meeting_id) REFERENCES public.meetings(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.signins
    ADD CONSTRAINT signins_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.signins
    ADD CONSTRAINT signins_sub_team_id_fkey FOREIGN KEY (sub_team_id) REFERENCES public.sub_teams(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.signins
    ADD CONSTRAINT signins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.signup_auditors
    ADD CONSTRAINT signup_auditors_invite_id_fkey FOREIGN KEY (invite_id) REFERENCES public.auditor_invites(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.signup_auditors
    ADD CONSTRAINT signup_auditors_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.signup_auditors
    ADD CONSTRAINT signup_auditors_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY public.signup_memberships
    ADD CONSTRAINT signup_memberships_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.signup_memberships
    ADD CONSTRAINT signup_memberships_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sub_team_links
    ADD CONSTRAINT sub_team_links_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.sub_team_links
    ADD CONSTRAINT sub_team_links_sub_team_id_fkey FOREIGN KEY (sub_team_id) REFERENCES public.sub_teams(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sub_team_members
    ADD CONSTRAINT sub_team_members_sub_team_id_fkey FOREIGN KEY (sub_team_id) REFERENCES public.sub_teams(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sub_team_members
    ADD CONSTRAINT sub_team_members_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.sub_team_members
    ADD CONSTRAINT sub_team_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sub_teams
    ADD CONSTRAINT sub_teams_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.sub_teams
    ADD CONSTRAINT sub_teams_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.task_comments
    ADD CONSTRAINT task_comments_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.task_comments
    ADD CONSTRAINT task_comments_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.project_tasks(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_auditors
    ADD CONSTRAINT team_auditors_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.team_auditors
    ADD CONSTRAINT team_auditors_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_auditors
    ADD CONSTRAINT team_auditors_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_claims
    ADD CONSTRAINT team_claims_claimer_id_fkey FOREIGN KEY (claimer_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_claims
    ADD CONSTRAINT team_claims_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_exports
    ADD CONSTRAINT team_exports_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_files
    ADD CONSTRAINT team_files_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_files
    ADD CONSTRAINT team_files_uploader_id_fkey FOREIGN KEY (uploader_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.team_kiosk_settings
    ADD CONSTRAINT team_kiosk_settings_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_kiosk_settings
    ADD CONSTRAINT team_kiosk_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.team_locations
    ADD CONSTRAINT team_locations_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.team_locations
    ADD CONSTRAINT team_locations_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_mentor_offered_by_fkey FOREIGN KEY (mentor_offered_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_modules
    ADD CONSTRAINT team_modules_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_modules
    ADD CONSTRAINT team_modules_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.team_open_kiosk_settings
    ADD CONSTRAINT team_open_kiosk_settings_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_open_kiosk_settings
    ADD CONSTRAINT team_open_kiosk_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.team_setup_state
    ADD CONSTRAINT team_setup_state_dismissed_by_fkey FOREIGN KEY (dismissed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.team_setup_state
    ADD CONSTRAINT team_setup_state_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_strategic_notes
    ADD CONSTRAINT team_strategic_notes_team_number_fkey FOREIGN KEY (team_number) REFERENCES public.teams(team_number) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_strategic_notes
    ADD CONSTRAINT team_strategic_notes_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.votes
    ADD CONSTRAINT votes_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.board_posts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.votes
    ADD CONSTRAINT votes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE public.account_deletion_schedule ENABLE ROW LEVEL SECURITY;

CREATE POLICY account_deletion_schedule_own_read ON public.account_deletion_schedule FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.ai_overview_batches ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ai_overview_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY ai_overviews_public_read ON public.ai_team_overviews FOR SELECT USING (true);

ALTER TABLE public.ai_summaries ENABLE ROW LEVEL SECURITY;

CREATE POLICY ai_summaries_team_read ON public.ai_summaries FOR SELECT USING (public.is_team_member(team_number));

ALTER TABLE public.ai_team_overviews ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.announcement_dismissals ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;

CREATE POLICY announcements_auditor_read ON public.announcements FOR SELECT TO authenticated USING (public.is_team_auditor(team_number));

CREATE POLICY announcements_lead_delete ON public.announcements FOR DELETE USING ((public.has_team_perm(team_number, 'manage_schedule'::text) AND (author_id = ( SELECT auth.uid() AS uid))));

CREATE POLICY announcements_lead_insert ON public.announcements FOR INSERT WITH CHECK (((author_id = ( SELECT auth.uid() AS uid)) AND public.has_team_perm(team_number, 'manage_schedule'::text)));

CREATE POLICY announcements_lead_update ON public.announcements FOR UPDATE USING ((public.has_team_perm(team_number, 'manage_schedule'::text) AND (author_id = ( SELECT auth.uid() AS uid)))) WITH CHECK ((public.has_team_perm(team_number, 'manage_schedule'::text) AND (author_id = ( SELECT auth.uid() AS uid))));

CREATE POLICY announcements_mentor_delete ON public.announcements FOR DELETE USING (public.has_team_perm(team_number, 'manage_schedule'::text));

CREATE POLICY announcements_mentor_update ON public.announcements FOR UPDATE USING (public.has_team_perm(team_number, 'manage_schedule'::text)) WITH CHECK (public.has_team_perm(team_number, 'manage_schedule'::text));

CREATE POLICY announcements_team_read ON public.announcements FOR SELECT USING (public.is_team_member(team_number));

ALTER TABLE public.api_cache ENABLE ROW LEVEL SECURITY;

CREATE POLICY assignments_mentor_delete ON public.scouting_assignments FOR DELETE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY assignments_mentor_insert ON public.scouting_assignments FOR INSERT WITH CHECK (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY assignments_mentor_update ON public.scouting_assignments FOR UPDATE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY assignments_scout_dismiss ON public.scouting_assignments FOR UPDATE USING ((scout_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((scout_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY assignments_team_read ON public.scouting_assignments FOR SELECT USING (public.is_team_member(team_number));

ALTER TABLE public.attendance_pins ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.auditor_invite_attempts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.auditor_invites ENABLE ROW LEVEL SECURITY;

CREATE POLICY auditor_invites_admin_read ON public.auditor_invites FOR SELECT TO authenticated USING (public.is_team_admin(team_number));

CREATE POLICY auditor_no_delete ON public.ai_summaries AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.announcement_dismissals AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.announcements AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.api_cache AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.budget_categories AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.budget_expenses AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.budget_funding AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.budget_funding_categories AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.build_log_comments AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.build_log_entries AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.build_log_likes AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.channel_members AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.channels AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.day_plan_blocks AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.day_plan_people AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.hour_adjustments AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.idea_cards AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.idea_comments AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.idea_links AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.idea_members AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.idea_todos AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.inventory_items AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.invite_link_attempts AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.invite_links AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.invite_referrals AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.join_codes AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.meeting_codes AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.meeting_notes AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.meeting_reminders_sent AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.meeting_rsvps AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.meetings AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.message_reactions AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.messages AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.moderation_results AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.our_robot AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.parent_contacts AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.part_requests AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.picklists AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.pit_form_config AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.pit_scouting AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.poll_votes AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.polls AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.project_links AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.project_tasks AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.projects AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.reports AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.safety_contacts AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.safety_flags AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.safety_outside_contacts AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.scout_form_config AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.scouting_assignments AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.scouting_entries AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.season_archive AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.season_configs AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.signins AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.sub_team_links AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.sub_team_members AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.sub_teams AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.task_comments AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.team_claims AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.team_files AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.team_locations AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.team_members AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.team_strategic_notes AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_delete ON public.teams AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.ai_summaries AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.announcement_dismissals AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.announcements AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.api_cache AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.budget_categories AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.budget_expenses AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.budget_funding AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.budget_funding_categories AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.build_log_comments AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.build_log_entries AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.build_log_likes AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.channel_members AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.channels AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.day_plan_blocks AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.day_plan_people AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.hour_adjustments AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.idea_cards AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.idea_comments AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.idea_links AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.idea_members AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.idea_todos AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.inventory_items AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.invite_link_attempts AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.invite_links AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.invite_referrals AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.join_codes AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.meeting_codes AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.meeting_notes AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.meeting_reminders_sent AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.meeting_rsvps AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.meetings AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.message_reactions AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.messages AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.moderation_results AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.our_robot AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.parent_contacts AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.part_requests AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.picklists AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.pit_form_config AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.pit_scouting AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.poll_votes AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.polls AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.project_links AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.project_tasks AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.projects AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.reports AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.safety_contacts AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.safety_flags AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.safety_outside_contacts AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.scout_form_config AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.scouting_assignments AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.scouting_entries AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.season_archive AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.season_configs AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.signins AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.sub_team_links AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.sub_team_members AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.sub_teams AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.task_comments AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.team_claims AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.team_files AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.team_locations AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.team_members AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.team_strategic_notes AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_insert ON public.teams AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.ai_summaries AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.announcement_dismissals AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.announcements AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.api_cache AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.budget_categories AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.budget_expenses AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.budget_funding AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.budget_funding_categories AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.build_log_comments AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.build_log_entries AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.build_log_likes AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.channel_members AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.channels AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.day_plan_blocks AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.day_plan_people AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.hour_adjustments AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.idea_cards AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.idea_comments AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.idea_links AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.idea_members AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.idea_todos AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.inventory_items AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.invite_link_attempts AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.invite_links AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.invite_referrals AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.join_codes AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.meeting_codes AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.meeting_notes AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.meeting_reminders_sent AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.meeting_rsvps AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.meetings AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.message_reactions AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.messages AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.moderation_results AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.our_robot AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.parent_contacts AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.part_requests AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.picklists AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.pit_form_config AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.pit_scouting AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.poll_votes AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.polls AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.project_links AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.project_tasks AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.projects AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.reports AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.safety_contacts AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.safety_flags AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.safety_outside_contacts AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.scout_form_config AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.scouting_assignments AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.scouting_entries AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.season_archive AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.season_configs AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.signins AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.sub_team_links AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.sub_team_members AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.sub_teams AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.task_comments AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.team_claims AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.team_files AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.team_locations AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.team_members AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.team_strategic_notes AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

CREATE POLICY auditor_no_update ON public.teams AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor)));

ALTER TABLE public.blocks_mutes ENABLE ROW LEVEL SECURITY;

CREATE POLICY blocks_mutes_self ON public.blocks_mutes USING ((user_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.board_comment_votes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.board_comments ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.board_posts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.budget_categories ENABLE ROW LEVEL SECURITY;

CREATE POLICY budget_categories_delete ON public.budget_categories FOR DELETE USING (public.has_team_perm(team_number, 'budget'::text));

CREATE POLICY budget_categories_insert ON public.budget_categories FOR INSERT WITH CHECK (public.has_team_perm(team_number, 'budget'::text));

CREATE POLICY budget_categories_select ON public.budget_categories FOR SELECT USING (public.has_team_perm(team_number, 'budget'::text));

CREATE POLICY budget_categories_update ON public.budget_categories FOR UPDATE USING (public.has_team_perm(team_number, 'budget'::text)) WITH CHECK (public.has_team_perm(team_number, 'budget'::text));

ALTER TABLE public.budget_expenses ENABLE ROW LEVEL SECURITY;

CREATE POLICY budget_expenses_delete ON public.budget_expenses FOR DELETE USING (public.has_team_perm(team_number, 'budget'::text));

CREATE POLICY budget_expenses_insert ON public.budget_expenses FOR INSERT WITH CHECK (public.has_team_perm(team_number, 'budget'::text));

CREATE POLICY budget_expenses_select ON public.budget_expenses FOR SELECT USING (public.has_team_perm(team_number, 'budget'::text));

CREATE POLICY budget_expenses_update ON public.budget_expenses FOR UPDATE USING (public.has_team_perm(team_number, 'budget'::text)) WITH CHECK (public.has_team_perm(team_number, 'budget'::text));

ALTER TABLE public.budget_funding ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.budget_funding_categories ENABLE ROW LEVEL SECURITY;

CREATE POLICY budget_funding_categories_delete ON public.budget_funding_categories FOR DELETE USING (public.has_team_perm(team_number, 'budget'::text));

CREATE POLICY budget_funding_categories_insert ON public.budget_funding_categories FOR INSERT WITH CHECK (public.has_team_perm(team_number, 'budget'::text));

CREATE POLICY budget_funding_categories_select ON public.budget_funding_categories FOR SELECT USING (public.is_team_member(team_number));

CREATE POLICY budget_funding_categories_update ON public.budget_funding_categories FOR UPDATE USING (public.has_team_perm(team_number, 'budget'::text)) WITH CHECK (public.has_team_perm(team_number, 'budget'::text));

CREATE POLICY budget_funding_delete ON public.budget_funding FOR DELETE USING (public.has_team_perm(team_number, 'budget'::text));

CREATE POLICY budget_funding_insert ON public.budget_funding FOR INSERT WITH CHECK (public.has_team_perm(team_number, 'budget'::text));

CREATE POLICY budget_funding_select ON public.budget_funding FOR SELECT USING (public.has_team_perm(team_number, 'budget'::text));

CREATE POLICY budget_funding_update ON public.budget_funding FOR UPDATE USING (public.has_team_perm(team_number, 'budget'::text)) WITH CHECK (public.has_team_perm(team_number, 'budget'::text));

CREATE POLICY build_log_author_delete ON public.build_log_entries FOR DELETE USING ((author_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY build_log_author_or_lead_update ON public.build_log_entries FOR UPDATE TO authenticated USING ((((author_id = ( SELECT auth.uid() AS uid)) AND public.is_team_member(team_number)) OR public.has_team_perm(team_number, 'manage_projects_scouting'::text))) WITH CHECK ((((author_id = ( SELECT auth.uid() AS uid)) AND public.is_team_member(team_number)) OR public.has_team_perm(team_number, 'manage_projects_scouting'::text)));

CREATE POLICY build_log_author_own ON public.build_log_entries FOR SELECT USING ((author_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.build_log_comment_votes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.build_log_comments ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.build_log_entries ENABLE ROW LEVEL SECURITY;

CREATE POLICY build_log_lead_admin_delete ON public.build_log_entries FOR DELETE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY build_log_lead_write ON public.build_log_entries FOR INSERT TO authenticated WITH CHECK (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

ALTER TABLE public.build_log_likes ENABLE ROW LEVEL SECURITY;

CREATE POLICY build_log_team_read ON public.build_log_entries FOR SELECT TO authenticated USING (public.is_team_member(team_number));

ALTER TABLE public.channel_members ENABLE ROW LEVEL SECURITY;

CREATE POLICY channel_members_auditor_read ON public.channel_members FOR SELECT TO authenticated USING (public.is_channel_auditor(channel_id));

CREATE POLICY channel_members_lead_delete ON public.channel_members FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.channels c
  WHERE ((c.id = channel_members.channel_id) AND (public.has_team_perm(c.team_number, 'manage_roster'::text) OR (public.is_team_member(c.team_number) AND (EXISTS ( SELECT 1
           FROM public.channel_members own
          WHERE ((own.channel_id = channel_members.channel_id) AND (own.user_id = ( SELECT auth.uid() AS uid)) AND (own.permission = 'channel_lead'::public.channel_permission))))))))));

CREATE POLICY channel_members_lead_insert ON public.channel_members FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.channels c
  WHERE ((c.id = channel_members.channel_id) AND (c.channel_type = ANY (ARRAY['standard'::public.channel_type, 'team'::public.channel_type])) AND (public.has_team_perm(c.team_number, 'manage_roster'::text) OR (public.is_team_member(c.team_number) AND (EXISTS ( SELECT 1
           FROM public.channel_members own
          WHERE ((own.channel_id = channel_members.channel_id) AND (own.user_id = ( SELECT auth.uid() AS uid)) AND (own.permission = 'channel_lead'::public.channel_permission))))))))));

CREATE POLICY channel_members_permission_update ON public.channel_members FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.channels c
  WHERE ((c.id = channel_members.channel_id) AND (public.has_team_perm(c.team_number, 'manage_roster'::text) OR (public.is_team_member(c.team_number) AND (EXISTS ( SELECT 1
           FROM public.channel_members own
          WHERE ((own.channel_id = channel_members.channel_id) AND (own.user_id = ( SELECT auth.uid() AS uid)) AND (own.permission = 'channel_lead'::public.channel_permission)))))))))) WITH CHECK (((permission <> 'channel_lead'::public.channel_permission) OR (EXISTS ( SELECT 1
   FROM public.channels c
  WHERE ((c.id = channel_members.channel_id) AND public.has_team_perm(c.team_number, 'manage_roster'::text))))));

CREATE POLICY channel_members_read ON public.channel_members FOR SELECT USING (public.is_channel_member(channel_id));

ALTER TABLE public.channels ENABLE ROW LEVEL SECURITY;

CREATE POLICY channels_auditor_read ON public.channels FOR SELECT TO authenticated USING (public.is_team_auditor(team_number));

CREATE POLICY channels_channel_read ON public.channels FOR SELECT USING ((public.is_channel_member(id) OR (created_by = ( SELECT auth.uid() AS uid))));

CREATE POLICY channels_mentor_delete ON public.channels FOR DELETE USING (public.has_team_perm(team_number, 'manage_roster'::text));

CREATE POLICY channels_mentor_insert ON public.channels FOR INSERT WITH CHECK ((public.has_team_perm(team_number, 'manage_roster'::text) AND (channel_type = 'standard'::public.channel_type)));

ALTER TABLE public.checkin_sends ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.checkin_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY claims_self_read ON public.team_claims FOR SELECT USING ((claimer_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.client_errors ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.clock_in_attempts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.contract_notices ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.day_plan_blocks ENABLE ROW LEVEL SECURITY;

CREATE POLICY day_plan_blocks_delete ON public.day_plan_blocks FOR DELETE TO authenticated USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY day_plan_blocks_insert ON public.day_plan_blocks FOR INSERT TO authenticated WITH CHECK ((public.has_team_perm(team_number, 'manage_projects_scouting'::text) AND ((created_by IS NULL) OR (created_by = ( SELECT auth.uid() AS uid)))));

CREATE POLICY day_plan_blocks_read ON public.day_plan_blocks FOR SELECT TO authenticated USING (public.is_team_member(team_number));

CREATE POLICY day_plan_blocks_update ON public.day_plan_blocks FOR UPDATE TO authenticated USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text)) WITH CHECK (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

ALTER TABLE public.day_plan_people ENABLE ROW LEVEL SECURITY;

CREATE POLICY day_plan_people_delete ON public.day_plan_people FOR DELETE TO authenticated USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY day_plan_people_insert ON public.day_plan_people FOR INSERT TO authenticated WITH CHECK (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY day_plan_people_read ON public.day_plan_people FOR SELECT TO authenticated USING (public.is_team_member(team_number));

CREATE POLICY dismissals_self_insert ON public.announcement_dismissals FOR INSERT TO authenticated WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.announcements a
  WHERE ((a.id = announcement_dismissals.announcement_id) AND public.is_team_member(a.team_number))))));

CREATE POLICY dismissals_self_read ON public.announcement_dismissals FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.event_replays ENABLE ROW LEVEL SECURITY;

CREATE POLICY event_replays_member_read ON public.event_replays FOR SELECT TO authenticated USING (public.is_team_member(team_number));

ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;

CREATE POLICY follows_self ON public.follows USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY ha_admin_adjust ON public.hour_adjustments FOR INSERT WITH CHECK ((public.is_team_adult(team_number) AND (kind = 'admin_adjustment'::text) AND (status = 'approved'::text) AND (created_by = ( SELECT auth.uid() AS uid))));

CREATE POLICY ha_admin_decide ON public.hour_adjustments FOR UPDATE USING ((public.is_team_adult(team_number) AND (status = 'pending'::text))) WITH CHECK (((status = ANY (ARRAY['approved'::text, 'rejected'::text])) AND (decided_by = ( SELECT auth.uid() AS uid)) AND (decided_at IS NOT NULL)));

CREATE POLICY ha_member_submit ON public.hour_adjustments FOR INSERT WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND (kind = 'member_submission'::text) AND (status = 'pending'::text) AND (created_by = ( SELECT auth.uid() AS uid)) AND public.is_team_member(team_number)));

CREATE POLICY ha_read ON public.hour_adjustments FOR SELECT USING ((((user_id = ( SELECT auth.uid() AS uid)) AND public.is_team_member(team_number)) OR public.is_team_adult(team_number)));

ALTER TABLE public.hour_adjustments ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.idea_cards ENABLE ROW LEVEL SECURITY;

CREATE POLICY idea_cards_delete ON public.idea_cards FOR DELETE USING ((public.is_idea_editor(team_number) AND (NOT is_general)));

CREATE POLICY idea_cards_insert ON public.idea_cards FOR INSERT WITH CHECK ((public.is_idea_editor(team_number) AND (created_by = ( SELECT auth.uid() AS uid)) AND (NOT is_general)));

CREATE POLICY idea_cards_select ON public.idea_cards FOR SELECT USING (public.is_team_member(team_number));

CREATE POLICY idea_cards_update ON public.idea_cards FOR UPDATE USING (public.is_idea_editor(team_number)) WITH CHECK (public.is_idea_editor(team_number));

ALTER TABLE public.idea_comments ENABLE ROW LEVEL SECURITY;

CREATE POLICY idea_comments_author_delete ON public.idea_comments FOR UPDATE USING ((author_id = ( SELECT auth.uid() AS uid))) WITH CHECK (((deleted = true) AND (author_id = ( SELECT auth.uid() AS uid))));

CREATE POLICY idea_comments_author_edit ON public.idea_comments FOR UPDATE USING (((author_id = ( SELECT auth.uid() AS uid)) AND (deleted = false))) WITH CHECK (((author_id = ( SELECT auth.uid() AS uid)) AND (deleted = false)));

CREATE POLICY idea_comments_insert ON public.idea_comments FOR INSERT WITH CHECK (((author_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.idea_cards ic
  WHERE ((ic.id = idea_comments.card_id) AND public.is_idea_editor(ic.team_number))))));

CREATE POLICY idea_comments_select ON public.idea_comments FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.idea_cards ic
  WHERE ((ic.id = idea_comments.card_id) AND public.is_team_member(ic.team_number)))));

ALTER TABLE public.idea_links ENABLE ROW LEVEL SECURITY;

CREATE POLICY idea_links_delete ON public.idea_links FOR DELETE USING (((added_by = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM public.idea_cards ic
  WHERE ((ic.id = idea_links.card_id) AND public.is_team_adult(ic.team_number))))));

CREATE POLICY idea_links_insert ON public.idea_links FOR INSERT WITH CHECK (((added_by = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.idea_cards ic
  WHERE ((ic.id = idea_links.card_id) AND public.is_idea_editor(ic.team_number))))));

CREATE POLICY idea_links_select ON public.idea_links FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.idea_cards ic
  WHERE ((ic.id = idea_links.card_id) AND public.is_team_member(ic.team_number)))));

ALTER TABLE public.idea_members ENABLE ROW LEVEL SECURITY;

CREATE POLICY idea_members_delete ON public.idea_members FOR DELETE USING (public.is_team_adult(team_number));

CREATE POLICY idea_members_insert ON public.idea_members FOR INSERT WITH CHECK (public.is_team_adult(team_number));

CREATE POLICY idea_members_select ON public.idea_members FOR SELECT USING (public.is_team_member(team_number));

ALTER TABLE public.idea_todos ENABLE ROW LEVEL SECURITY;

CREATE POLICY idea_todos_delete ON public.idea_todos FOR DELETE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY idea_todos_insert ON public.idea_todos FOR INSERT WITH CHECK (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY idea_todos_select ON public.idea_todos FOR SELECT USING (public.is_team_member(team_number));

CREATE POLICY idea_todos_update ON public.idea_todos FOR UPDATE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text)) WITH CHECK (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY inventory_read ON public.inventory_items FOR SELECT USING (public.is_team_member(team_number));

CREATE POLICY inventory_write ON public.inventory_items USING (public.is_team_member(team_number)) WITH CHECK (public.is_team_member(team_number));

ALTER TABLE public.invite_link_attempts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.invite_links ENABLE ROW LEVEL SECURITY;

CREATE POLICY invite_links_creator_delete ON public.invite_links FOR DELETE USING ((created_by = ( SELECT auth.uid() AS uid)));

CREATE POLICY invite_links_creator_read ON public.invite_links FOR SELECT USING ((created_by = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.invite_referrals ENABLE ROW LEVEL SECURITY;

CREATE POLICY invite_referrals_own_read ON public.invite_referrals FOR SELECT USING ((referrer_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.join_codes ENABLE ROW LEVEL SECURITY;

CREATE POLICY join_codes_mentor_admin ON public.join_codes USING (((type = 'mentor'::public.join_code_type) AND public.is_team_admin(team_number))) WITH CHECK (((type = 'mentor'::public.join_code_type) AND public.is_team_admin(team_number)));

CREATE POLICY join_codes_student_manage ON public.join_codes USING (((type = 'student'::public.join_code_type) AND public.has_team_perm(team_number, 'manage_roster'::text))) WITH CHECK (((type = 'student'::public.join_code_type) AND public.has_team_perm(team_number, 'manage_roster'::text)));

ALTER TABLE public.kiosk_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY kiosk_sessions_managers_read ON public.kiosk_sessions FOR SELECT TO authenticated USING ((public.has_team_perm(team_number, 'manage_schedule'::text) OR public.is_team_adult(team_number)));

ALTER TABLE public.match_form_templates ENABLE ROW LEVEL SECURITY;

CREATE POLICY match_form_templates_read ON public.match_form_templates FOR SELECT TO authenticated USING ((published_at IS NOT NULL));

ALTER TABLE public.match_form_versions ENABLE ROW LEVEL SECURITY;

CREATE POLICY match_form_versions_read ON public.match_form_versions FOR SELECT TO authenticated USING (public.is_team_member(team_number));

ALTER TABLE public.meeting_codes ENABLE ROW LEVEL SECURITY;

CREATE POLICY meeting_codes_admin_insert ON public.meeting_codes FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.meetings m
  WHERE ((m.id = meeting_codes.meeting_id) AND public.has_team_perm(m.team_number, 'manage_schedule'::text)))));

CREATE POLICY meeting_codes_admin_update ON public.meeting_codes FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.meetings m
  WHERE ((m.id = meeting_codes.meeting_id) AND public.has_team_perm(m.team_number, 'manage_schedule'::text)))));

CREATE POLICY meeting_codes_manager_read ON public.meeting_codes FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.meetings m
  WHERE ((m.id = meeting_codes.meeting_id) AND public.has_team_perm(m.team_number, 'manage_schedule'::text)))));

CREATE POLICY meeting_codes_meetings_only ON public.meeting_codes AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM public.meetings m
  WHERE ((m.id = meeting_codes.meeting_id) AND (m.kind = 'meeting'::text)))));

ALTER TABLE public.meeting_notes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_reminders_sent ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_rsvps ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meetings ENABLE ROW LEVEL SECURITY;

CREATE POLICY meetings_admin_delete ON public.meetings FOR DELETE USING (public.has_team_perm(team_number, 'manage_schedule'::text));

CREATE POLICY meetings_admin_insert ON public.meetings FOR INSERT WITH CHECK (public.has_team_perm(team_number, 'manage_schedule'::text));

CREATE POLICY meetings_admin_update ON public.meetings FOR UPDATE USING (public.has_team_perm(team_number, 'manage_schedule'::text));

CREATE POLICY meetings_open_server_only_delete ON public.meetings AS RESTRICTIVE FOR DELETE TO authenticated USING ((kind = 'meeting'::text));

CREATE POLICY meetings_open_server_only_insert ON public.meetings AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((kind = 'meeting'::text));

CREATE POLICY meetings_open_server_only_update ON public.meetings AS RESTRICTIVE FOR UPDATE TO authenticated USING ((kind = 'meeting'::text)) WITH CHECK ((kind = 'meeting'::text));

CREATE POLICY meetings_team ON public.meetings FOR SELECT USING (public.is_team_member(team_number));

CREATE POLICY members_read ON public.team_members FOR SELECT USING (((user_id = ( SELECT auth.uid() AS uid)) OR public.is_team_member(team_number)));

CREATE POLICY members_roster_remove ON public.team_members FOR DELETE TO authenticated USING (((role = ANY (ARRAY['mentor'::public.team_role, 'student'::public.team_role])) AND (user_id <> ( SELECT auth.uid() AS uid)) AND (public.is_team_admin(team_number) OR ((role = 'student'::public.team_role) AND public.is_team_adult(team_number)))));

CREATE POLICY members_self_leave ON public.team_members FOR DELETE TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) AND (role <> 'team_admin'::public.team_role)));

ALTER TABLE public.membership_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY membership_history_self_read ON public.membership_history FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.message_archive ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY messages_auditor_read ON public.messages FOR SELECT TO authenticated USING (public.is_channel_auditor(channel_id));

CREATE POLICY messages_author_edit ON public.messages FOR UPDATE USING (((author_id = ( SELECT auth.uid() AS uid)) AND (deleted = false) AND public.is_channel_sender(channel_id))) WITH CHECK (((author_id = ( SELECT auth.uid() AS uid)) AND (deleted = false) AND public.is_channel_sender(channel_id)));

CREATE POLICY messages_author_unsend ON public.messages FOR UPDATE USING (((author_id = ( SELECT auth.uid() AS uid)) AND (deleted = false) AND public.is_channel_sender(channel_id))) WITH CHECK (((deleted = true) AND (author_id = ( SELECT auth.uid() AS uid)) AND public.is_channel_sender(channel_id)));

CREATE POLICY messages_channel_read ON public.messages FOR SELECT USING (public.is_channel_member(channel_id));

ALTER TABLE public.moderation_results ENABLE ROW LEVEL SECURITY;

CREATE POLICY module_gate ON public.ai_summaries AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'scouting.pick_board'::text)) WITH CHECK (public.team_module_on(team_number, 'scouting.pick_board'::text));

CREATE POLICY module_gate ON public.announcements AS RESTRICTIVE TO anon, authenticated USING ((public.is_team_auditor(team_number) OR public.team_module_on(team_number, 'chat.announcements'::text))) WITH CHECK ((public.is_team_auditor(team_number) OR public.team_module_on(team_number, 'chat.announcements'::text)));

CREATE POLICY module_gate ON public.budget_categories AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'budget'::text)) WITH CHECK (public.team_module_on(team_number, 'budget'::text));

CREATE POLICY module_gate ON public.budget_expenses AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'budget'::text)) WITH CHECK (public.team_module_on(team_number, 'budget'::text));

CREATE POLICY module_gate ON public.budget_funding AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'budget'::text)) WITH CHECK (public.team_module_on(team_number, 'budget'::text));

CREATE POLICY module_gate ON public.budget_funding_categories AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'budget'::text)) WITH CHECK (public.team_module_on(team_number, 'budget'::text));

CREATE POLICY module_gate ON public.build_log_comment_votes AS RESTRICTIVE TO anon, authenticated USING (public.module_on_build_comment(comment_id)) WITH CHECK (public.module_on_build_comment(comment_id));

CREATE POLICY module_gate ON public.build_log_comments AS RESTRICTIVE TO anon, authenticated USING (public.module_on_build_entry(entry_id)) WITH CHECK (public.module_on_build_entry(entry_id));

CREATE POLICY module_gate ON public.build_log_entries AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'build_log'::text)) WITH CHECK (public.team_module_on(team_number, 'build_log'::text));

CREATE POLICY module_gate ON public.build_log_likes AS RESTRICTIVE TO anon, authenticated USING (public.module_on_build_entry(entry_id)) WITH CHECK (public.module_on_build_entry(entry_id));

CREATE POLICY module_gate ON public.channel_members AS RESTRICTIVE TO anon, authenticated USING (public.module_on_channel(channel_id)) WITH CHECK (public.module_on_channel(channel_id));

CREATE POLICY module_gate ON public.channels AS RESTRICTIVE TO anon, authenticated USING ((public.is_team_auditor(team_number) OR public.team_module_on(team_number, public.channel_feature((channel_type)::text)))) WITH CHECK ((public.is_team_auditor(team_number) OR public.team_module_on(team_number, public.channel_feature((channel_type)::text))));

CREATE POLICY module_gate ON public.day_plan_blocks AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'scouting.match_day'::text)) WITH CHECK (public.team_module_on(team_number, 'scouting.match_day'::text));

CREATE POLICY module_gate ON public.day_plan_people AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'scouting.match_day'::text)) WITH CHECK (public.team_module_on(team_number, 'scouting.match_day'::text));

CREATE POLICY module_gate ON public.hour_adjustments AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'hours'::text)) WITH CHECK (public.team_module_on(team_number, 'hours'::text));

CREATE POLICY module_gate ON public.idea_cards AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'ideas'::text)) WITH CHECK (public.team_module_on(team_number, 'ideas'::text));

CREATE POLICY module_gate ON public.idea_comments AS RESTRICTIVE TO anon, authenticated USING (public.module_on_idea_card(card_id)) WITH CHECK (public.module_on_idea_card(card_id));

CREATE POLICY module_gate ON public.idea_links AS RESTRICTIVE TO anon, authenticated USING (public.module_on_idea_card(card_id)) WITH CHECK (public.module_on_idea_card(card_id));

CREATE POLICY module_gate ON public.idea_members AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'ideas'::text)) WITH CHECK (public.team_module_on(team_number, 'ideas'::text));

CREATE POLICY module_gate ON public.idea_todos AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'ideas'::text)) WITH CHECK (public.team_module_on(team_number, 'ideas'::text));

CREATE POLICY module_gate ON public.inventory_items AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'inventory'::text)) WITH CHECK (public.team_module_on(team_number, 'inventory'::text));

CREATE POLICY module_gate ON public.kiosk_sessions AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'hours'::text)) WITH CHECK (public.team_module_on(team_number, 'hours'::text));

CREATE POLICY module_gate ON public.match_form_versions AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'scouting'::text)) WITH CHECK (public.team_module_on(team_number, 'scouting.match_form'::text));

CREATE POLICY module_gate ON public.meeting_rsvps AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'rsvps'::text)) WITH CHECK (public.team_module_on(team_number, 'rsvps'::text));

CREATE POLICY module_gate ON public.message_reactions AS RESTRICTIVE TO anon, authenticated USING (public.module_on_message(message_id)) WITH CHECK (public.module_on_message(message_id));

CREATE POLICY module_gate ON public.messages AS RESTRICTIVE TO anon, authenticated USING (public.module_on_channel(channel_id)) WITH CHECK (public.module_on_channel(channel_id));

CREATE POLICY module_gate ON public.our_robot AS RESTRICTIVE TO anon, authenticated USING (public.team_any_on(team_number, ARRAY['scouting.pit_scout'::text, 'scouting.pit_data'::text])) WITH CHECK (public.team_module_on(team_number, 'scouting.pit_scout'::text));

CREATE POLICY module_gate ON public.parent_contacts AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'parents'::text)) WITH CHECK (public.team_module_on(team_number, 'parents'::text));

CREATE POLICY module_gate ON public.part_requests AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'projects'::text)) WITH CHECK (public.team_module_on(team_number, 'projects'::text));

CREATE POLICY module_gate ON public.picklists AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'scouting.pick_board'::text)) WITH CHECK (public.team_module_on(team_number, 'scouting.pick_board'::text));

CREATE POLICY module_gate ON public.pit_form_config AS RESTRICTIVE TO anon, authenticated USING (public.team_any_on(team_number, ARRAY['scouting.pit_scout'::text, 'scouting.pit_data'::text])) WITH CHECK (public.team_module_on(team_number, 'scouting.pit_scout'::text));

CREATE POLICY module_gate ON public.pit_scouting AS RESTRICTIVE TO anon, authenticated USING (public.team_any_on(team_number, ARRAY['scouting.pit_scout'::text, 'scouting.pit_data'::text, 'scouting.leaderboard'::text])) WITH CHECK (public.team_module_on(team_number, 'scouting.pit_scout'::text));

CREATE POLICY module_gate ON public.poll_votes AS RESTRICTIVE TO anon, authenticated USING (public.module_on_poll(poll_id)) WITH CHECK (public.module_on_poll(poll_id));

CREATE POLICY module_gate ON public.polls AS RESTRICTIVE TO anon, authenticated USING (public.module_on_poll_parts(channel_id, announcement_id)) WITH CHECK (public.module_on_poll_parts(channel_id, announcement_id));

CREATE POLICY module_gate ON public.project_links AS RESTRICTIVE TO anon, authenticated USING (public.module_on_project(project_id)) WITH CHECK (public.module_on_project(project_id));

CREATE POLICY module_gate ON public.project_tasks AS RESTRICTIVE TO anon, authenticated USING (public.module_on_project(project_id)) WITH CHECK (public.module_on_project(project_id));

CREATE POLICY module_gate ON public.projects AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'projects'::text)) WITH CHECK (public.team_module_on(team_number, 'projects'::text));

CREATE POLICY module_gate ON public.scout_form_config AS RESTRICTIVE TO anon, authenticated USING (public.team_any_on(team_number, ARRAY['scouting.scout'::text, 'scouting.pit_scout'::text, 'scouting.pit_data'::text])) WITH CHECK (public.team_any_on(team_number, ARRAY['scouting.scout'::text, 'scouting.pit_scout'::text, 'scouting.pit_data'::text]));

CREATE POLICY module_gate ON public.scouting_assignments AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'scouting.assignments'::text)) WITH CHECK (public.team_module_on(team_number, 'scouting.assignments'::text));

CREATE POLICY module_gate ON public.scouting_entries AS RESTRICTIVE TO anon, authenticated USING (public.team_any_on(team_number, ARRAY['scouting.scout'::text, 'scouting.pick_board'::text, 'scouting.scouting_data'::text, 'scouting.leaderboard'::text])) WITH CHECK (public.team_any_on(team_number, ARRAY['scouting.scout'::text, 'scouting.scouting_data'::text]));

CREATE POLICY module_gate ON public.signins AS RESTRICTIVE TO anon, authenticated USING (public.module_on_meeting(meeting_id)) WITH CHECK (public.module_on_meeting(meeting_id));

CREATE POLICY module_gate ON public.task_comments AS RESTRICTIVE TO anon, authenticated USING (public.module_on_task(task_id)) WITH CHECK (public.module_on_task(task_id));

CREATE POLICY module_gate ON public.team_files AS RESTRICTIVE TO anon, authenticated USING (public.module_on_team_file(team_number, context, context_id)) WITH CHECK (public.module_on_team_file(team_number, context, context_id));

CREATE POLICY module_gate ON public.team_kiosk_settings AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'hours'::text)) WITH CHECK (public.team_module_on(team_number, 'hours'::text));

CREATE POLICY module_gate ON public.team_locations AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'hours'::text)) WITH CHECK (public.team_module_on(team_number, 'hours'::text));

CREATE POLICY module_gate ON public.team_open_kiosk_settings AS RESTRICTIVE TO anon, authenticated USING (public.team_module_on(team_number, 'hours'::text)) WITH CHECK (public.team_module_on(team_number, 'hours'::text));

CREATE POLICY module_gate ON public.team_strategic_notes AS RESTRICTIVE TO anon, authenticated USING (public.team_any_on(team_number, ARRAY['scouting.scout'::text, 'scouting.pit_scout'::text, 'scouting.pit_data'::text])) WITH CHECK (public.team_any_on(team_number, ARRAY['scouting.scout'::text, 'scouting.pit_scout'::text, 'scouting.pit_data'::text]));

CREATE POLICY module_gate_delete ON public.match_form_versions AS RESTRICTIVE FOR DELETE TO anon, authenticated USING (public.team_module_on(team_number, 'scouting.match_form'::text));

CREATE POLICY module_gate_delete ON public.our_robot AS RESTRICTIVE FOR DELETE TO anon, authenticated USING (public.team_module_on(team_number, 'scouting.pit_scout'::text));

CREATE POLICY module_gate_delete ON public.pit_form_config AS RESTRICTIVE FOR DELETE TO anon, authenticated USING (public.team_module_on(team_number, 'scouting.pit_scout'::text));

CREATE POLICY module_gate_delete ON public.pit_scouting AS RESTRICTIVE FOR DELETE TO anon, authenticated USING (public.team_module_on(team_number, 'scouting.pit_scout'::text));

CREATE POLICY module_gate_delete ON public.scouting_entries AS RESTRICTIVE FOR DELETE TO anon, authenticated USING (public.team_any_on(team_number, ARRAY['scouting.scout'::text, 'scouting.scouting_data'::text]));

CREATE POLICY notes_mentor_insert ON public.meeting_notes FOR INSERT TO authenticated WITH CHECK (((author_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.meetings m
  WHERE ((m.id = meeting_notes.meeting_id) AND (public.is_team_adult(m.team_number) OR public.has_team_perm(m.team_number, 'manage_schedule'::text)))))));

CREATE POLICY notes_mentor_read ON public.meeting_notes FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.meetings m
  WHERE ((m.id = meeting_notes.meeting_id) AND (public.is_team_adult(m.team_number) OR public.has_team_perm(m.team_number, 'manage_schedule'::text))))));

CREATE POLICY notes_mentor_update ON public.meeting_notes FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.meetings m
  WHERE ((m.id = meeting_notes.meeting_id) AND (public.is_team_adult(m.team_number) OR public.has_team_perm(m.team_number, 'manage_schedule'::text)))))) WITH CHECK (((author_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.meetings m
  WHERE ((m.id = meeting_notes.meeting_id) AND (public.is_team_adult(m.team_number) OR public.has_team_perm(m.team_number, 'manage_schedule'::text)))))));

CREATE POLICY notif_prefs_self ON public.notification_prefs USING ((user_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.notification_prefs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY notifications_self ON public.notifications FOR SELECT USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY notifications_self_update ON public.notifications FOR UPDATE USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY notifications_student_notices ON public.notifications AS RESTRICTIVE FOR SELECT TO authenticated USING (((kind = ANY (public.account_notice_kinds())) OR (NOT public.my_student_notices_hidden(team_number))));

CREATE POLICY open_kiosk_settings_read ON public.team_open_kiosk_settings FOR SELECT TO authenticated USING (public.is_team_adult(team_number));

ALTER TABLE public.orphan_notices ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.our_robot ENABLE ROW LEVEL SECURITY;

CREATE POLICY our_robot_read ON public.our_robot FOR SELECT USING (public.is_team_member(team_number));

CREATE POLICY our_robot_write ON public.our_robot USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

ALTER TABLE public.parent_contacts ENABLE ROW LEVEL SECURITY;

CREATE POLICY parent_contacts_delete ON public.parent_contacts FOR DELETE USING (public.is_team_adult(team_number));

CREATE POLICY parent_contacts_insert ON public.parent_contacts FOR INSERT WITH CHECK ((public.is_team_adult(team_number) AND (added_by = ( SELECT auth.uid() AS uid))));

CREATE POLICY parent_contacts_select ON public.parent_contacts FOR SELECT USING (public.is_team_adult(team_number));

CREATE POLICY parent_contacts_update ON public.parent_contacts FOR UPDATE USING (public.is_team_adult(team_number)) WITH CHECK (public.is_team_adult(team_number));

ALTER TABLE public.part_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY part_requests_delete ON public.part_requests FOR DELETE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY part_requests_insert ON public.part_requests FOR INSERT WITH CHECK (public.is_team_member(team_number));

CREATE POLICY part_requests_select ON public.part_requests FOR SELECT USING (public.is_team_member(team_number));

CREATE POLICY part_requests_update ON public.part_requests FOR UPDATE USING ((public.is_team_member(team_number) AND ((created_by = ( SELECT auth.uid() AS uid)) OR public.has_team_perm(team_number, 'manage_projects_scouting'::text)))) WITH CHECK ((public.is_team_member(team_number) AND ((created_by = ( SELECT auth.uid() AS uid)) OR public.has_team_perm(team_number, 'manage_projects_scouting'::text))));

ALTER TABLE public.pending_storage_deletions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.picklists ENABLE ROW LEVEL SECURITY;

CREATE POLICY picklists_lead_update ON public.picklists FOR UPDATE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY picklists_lead_write ON public.picklists FOR INSERT WITH CHECK (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY picklists_team_read ON public.picklists FOR SELECT USING (public.is_team_member(team_number));

ALTER TABLE public.pit_form_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY pit_form_config_delete ON public.pit_form_config FOR DELETE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY pit_form_config_insert ON public.pit_form_config FOR INSERT WITH CHECK (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY pit_form_config_read ON public.pit_form_config FOR SELECT USING ((public.is_team_member(team_number) OR public.has_team_perm(team_number, 'manage_projects_scouting'::text)));

CREATE POLICY pit_form_config_update ON public.pit_form_config FOR UPDATE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

ALTER TABLE public.pit_scouting ENABLE ROW LEVEL SECURITY;

CREATE POLICY pit_scouting_delete ON public.pit_scouting FOR DELETE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY pit_scouting_insert ON public.pit_scouting FOR INSERT WITH CHECK (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY pit_scouting_read ON public.pit_scouting FOR SELECT USING ((public.is_team_member(team_number) OR public.has_team_perm(team_number, 'manage_projects_scouting'::text)));

CREATE POLICY pit_scouting_update ON public.pit_scouting FOR UPDATE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

ALTER TABLE public.poll_votes ENABLE ROW LEVEL SECURITY;

CREATE POLICY poll_votes_auditor_read ON public.poll_votes FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.polls p
  WHERE ((p.id = poll_votes.poll_id) AND public.is_channel_auditor(p.channel_id)))));

CREATE POLICY poll_votes_select ON public.poll_votes FOR SELECT USING ((EXISTS ( SELECT 1
   FROM (public.polls p
     JOIN public.channels c ON ((c.id = p.channel_id)))
  WHERE ((p.id = poll_votes.poll_id) AND public.is_team_member(c.team_number)))));

CREATE POLICY poll_votes_write ON public.poll_votes USING (((user_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM (public.polls p
     JOIN public.channels c ON ((c.id = p.channel_id)))
  WHERE ((p.id = poll_votes.poll_id) AND public.is_team_member(c.team_number))))));

ALTER TABLE public.polls ENABLE ROW LEVEL SECURITY;

CREATE POLICY polls_auditor_read ON public.polls FOR SELECT TO authenticated USING (public.is_channel_auditor(channel_id));

CREATE POLICY polls_creator_close ON public.polls FOR UPDATE USING (((created_by = ( SELECT auth.uid() AS uid)) AND (message_id IS NOT NULL))) WITH CHECK (((created_by = ( SELECT auth.uid() AS uid)) AND (message_id IS NOT NULL)));

CREATE POLICY polls_insert ON public.polls FOR INSERT WITH CHECK (((created_by = ( SELECT auth.uid() AS uid)) AND (((announcement_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.channels c
  WHERE ((c.id = polls.channel_id) AND public.has_team_perm(c.team_number, 'manage_schedule'::text))))) OR ((message_id IS NOT NULL) AND public.is_channel_sender(channel_id) AND (EXISTS ( SELECT 1
   FROM (public.messages m
     JOIN public.channels c ON ((c.id = m.channel_id)))
  WHERE ((m.id = polls.message_id) AND (m.channel_id = polls.channel_id) AND (m.author_id = ( SELECT auth.uid() AS uid)) AND (c.channel_type <> 'announcements'::public.channel_type))))))));

CREATE POLICY polls_lead_update ON public.polls FOR UPDATE USING (((created_by = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.channels c
  WHERE ((c.id = polls.channel_id) AND public.has_team_perm(c.team_number, 'manage_schedule'::text)))))) WITH CHECK (((created_by = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.channels c
  WHERE ((c.id = polls.channel_id) AND public.has_team_perm(c.team_number, 'manage_schedule'::text))))));

CREATE POLICY polls_mentor_update ON public.polls FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.channels c
  WHERE ((c.id = polls.channel_id) AND public.has_team_perm(c.team_number, 'manage_schedule'::text))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.channels c
  WHERE ((c.id = polls.channel_id) AND public.has_team_perm(c.team_number, 'manage_schedule'::text)))));

CREATE POLICY polls_select ON public.polls FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.channels c
  WHERE ((c.id = polls.channel_id) AND public.is_team_member(c.team_number)))));

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY profiles_self_read ON public.profiles FOR SELECT USING ((id = ( SELECT auth.uid() AS uid)));

CREATE POLICY profiles_self_update ON public.profiles FOR UPDATE USING ((id = ( SELECT auth.uid() AS uid)));

CREATE POLICY profiles_teammate_read ON public.profiles FOR SELECT USING ((EXISTS ( SELECT 1
   FROM (public.team_members a
     JOIN public.team_members b ON ((b.team_number = a.team_number)))
  WHERE ((a.user_id = ( SELECT auth.uid() AS uid)) AND (b.user_id = profiles.id) AND (a.role <> 'pending_mentor'::public.team_role) AND ((b.role <> 'pending_mentor'::public.team_role) OR (a.role = 'team_admin'::public.team_role))))));

ALTER TABLE public.project_links ENABLE ROW LEVEL SECURITY;

CREATE POLICY project_links_delete ON public.project_links FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = project_links.project_id) AND public.has_team_perm(p.team_number, 'manage_projects_scouting'::text)))));

CREATE POLICY project_links_insert ON public.project_links FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = project_links.project_id) AND public.has_team_perm(p.team_number, 'manage_projects_scouting'::text)))));

CREATE POLICY project_links_select ON public.project_links FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = project_links.project_id) AND public.is_team_member(p.team_number)))));

CREATE POLICY project_links_update ON public.project_links FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = project_links.project_id) AND public.has_team_perm(p.team_number, 'manage_projects_scouting'::text))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = project_links.project_id) AND public.has_team_perm(p.team_number, 'manage_projects_scouting'::text)))));

ALTER TABLE public.project_tasks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;

CREATE POLICY projects_delete ON public.projects FOR DELETE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY projects_insert ON public.projects FOR INSERT WITH CHECK (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY projects_select ON public.projects FOR SELECT USING (public.is_team_member(team_number));

CREATE POLICY projects_update ON public.projects FOR UPDATE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text)) WITH CHECK (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY reactions_auditor_read ON public.message_reactions FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.messages m
  WHERE ((m.id = message_reactions.message_id) AND public.is_channel_auditor(m.channel_id)))));

CREATE POLICY reactions_channel_read ON public.message_reactions FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.messages m
  WHERE ((m.id = message_reactions.message_id) AND public.is_channel_member(m.channel_id)))));

CREATE POLICY reactions_own_delete ON public.message_reactions FOR DELETE USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY reactions_own_insert ON public.message_reactions FOR INSERT WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.messages m
  WHERE ((m.id = message_reactions.message_id) AND public.is_channel_member(m.channel_id) AND (NOT m.deleted))))));

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;

CREATE POLICY reports_auth_insert ON public.reports FOR INSERT WITH CHECK ((reporter_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY rsvps_read ON public.meeting_rsvps FOR SELECT USING (public.is_team_member(team_number));

CREATE POLICY rsvps_write ON public.meeting_rsvps USING (((user_id = ( SELECT auth.uid() AS uid)) AND public.is_team_member(team_number)));

ALTER TABLE public.safety_contacts ENABLE ROW LEVEL SECURITY;

CREATE POLICY safety_contacts_admin_delete ON public.safety_contacts FOR DELETE TO authenticated USING (public.is_team_admin(team_number));

CREATE POLICY safety_contacts_admin_insert ON public.safety_contacts FOR INSERT TO authenticated WITH CHECK (public.is_team_admin(team_number));

CREATE POLICY safety_contacts_read ON public.safety_contacts FOR SELECT TO authenticated USING ((public.is_team_admin(team_number) OR (user_id = ( SELECT auth.uid() AS uid))));

ALTER TABLE public.safety_flags ENABLE ROW LEVEL SECURITY;

CREATE POLICY safety_flags_contact_read ON public.safety_flags FOR SELECT TO authenticated USING (public.is_safety_contact(team_number));

CREATE POLICY safety_flags_contact_update ON public.safety_flags FOR UPDATE TO authenticated USING (public.is_safety_contact(team_number)) WITH CHECK (public.is_safety_contact(team_number));

CREATE POLICY safety_outside_admin_delete ON public.safety_outside_contacts FOR DELETE TO authenticated USING (public.is_team_admin(team_number));

CREATE POLICY safety_outside_admin_insert ON public.safety_outside_contacts FOR INSERT TO authenticated WITH CHECK (public.is_team_admin(team_number));

CREATE POLICY safety_outside_admin_read ON public.safety_outside_contacts FOR SELECT TO authenticated USING (public.is_team_admin(team_number));

ALTER TABLE public.safety_outside_contacts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.safety_reminder_log ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.saved_teams ENABLE ROW LEVEL SECURITY;

CREATE POLICY saved_teams_lead_insert ON public.saved_teams FOR INSERT TO authenticated WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.team_members tm
  WHERE ((tm.user_id = ( SELECT auth.uid() AS uid)) AND ((tm.role = ANY (ARRAY['team_admin'::public.team_role, 'mentor'::public.team_role])) OR tm.perm_manage_projects_scouting))))));

CREATE POLICY saved_teams_self_delete ON public.saved_teams FOR DELETE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY saved_teams_self_read ON public.saved_teams FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.scheduled_calls ENABLE ROW LEVEL SECURITY;

CREATE POLICY scout_config_delete ON public.scout_form_config FOR DELETE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY scout_config_insert ON public.scout_form_config FOR INSERT WITH CHECK (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY scout_config_read ON public.scout_form_config FOR SELECT USING ((public.is_team_member(team_number) OR public.has_team_perm(team_number, 'manage_projects_scouting'::text)));

CREATE POLICY scout_config_update ON public.scout_form_config FOR UPDATE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY scout_entries_delete ON public.scouting_entries FOR DELETE USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

CREATE POLICY scout_entries_insert ON public.scouting_entries FOR INSERT WITH CHECK ((public.is_team_member(team_number) AND (scout_id = ( SELECT auth.uid() AS uid))));

CREATE POLICY scout_entries_team_read ON public.scouting_entries FOR SELECT USING (public.is_team_member(team_number));

CREATE POLICY scout_entries_update ON public.scouting_entries FOR UPDATE USING ((public.has_team_perm(team_number, 'manage_projects_scouting'::text) OR (scout_id = ( SELECT auth.uid() AS uid)))) WITH CHECK ((public.has_team_perm(team_number, 'manage_projects_scouting'::text) OR (scout_id = ( SELECT auth.uid() AS uid))));

ALTER TABLE public.scout_form_config ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.scout_signing_keys ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.scouting_assignments ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.scouting_entries ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.season_archive ENABLE ROW LEVEL SECURITY;

CREATE POLICY season_archive_admin_read ON public.season_archive FOR SELECT USING (public.is_team_adult(team_number));

ALTER TABLE public.season_configs ENABLE ROW LEVEL SECURITY;

CREATE POLICY season_public_read ON public.season_configs FOR SELECT USING (true);

ALTER TABLE public.server_created_accounts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.signins ENABLE ROW LEVEL SECURITY;

CREATE POLICY signins_self_clockout ON public.signins FOR UPDATE USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY signins_team_read ON public.signins FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.meetings m
  WHERE ((m.id = signins.meeting_id) AND public.is_team_member(m.team_number)))));

ALTER TABLE public.signup_auditors ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.signup_memberships ENABLE ROW LEVEL SECURITY;

CREATE POLICY strategic_notes_read ON public.team_strategic_notes FOR SELECT USING (public.is_team_member(team_number));

CREATE POLICY strategic_notes_write ON public.team_strategic_notes USING (public.has_team_perm(team_number, 'manage_projects_scouting'::text));

ALTER TABLE public.sub_team_links ENABLE ROW LEVEL SECURITY;

CREATE POLICY sub_team_links_delete ON public.sub_team_links FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.sub_teams st
  WHERE ((st.id = sub_team_links.sub_team_id) AND public.has_team_perm(st.team_number, 'manage_projects_scouting'::text)))));

CREATE POLICY sub_team_links_insert ON public.sub_team_links FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.sub_teams st
  WHERE ((st.id = sub_team_links.sub_team_id) AND public.has_team_perm(st.team_number, 'manage_projects_scouting'::text)))));

CREATE POLICY sub_team_links_select ON public.sub_team_links FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.sub_teams st
  WHERE ((st.id = sub_team_links.sub_team_id) AND public.is_team_member(st.team_number)))));

CREATE POLICY sub_team_links_update ON public.sub_team_links FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.sub_teams st
  WHERE ((st.id = sub_team_links.sub_team_id) AND public.has_team_perm(st.team_number, 'manage_projects_scouting'::text))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.sub_teams st
  WHERE ((st.id = sub_team_links.sub_team_id) AND public.has_team_perm(st.team_number, 'manage_projects_scouting'::text)))));

ALTER TABLE public.sub_team_members ENABLE ROW LEVEL SECURITY;

CREATE POLICY sub_team_members_delete ON public.sub_team_members FOR DELETE USING (public.has_team_perm(team_number, 'manage_roster'::text));

CREATE POLICY sub_team_members_insert ON public.sub_team_members FOR INSERT WITH CHECK (public.has_team_perm(team_number, 'manage_roster'::text));

CREATE POLICY sub_team_members_select ON public.sub_team_members FOR SELECT USING (public.is_team_member(team_number));

CREATE POLICY sub_team_members_update ON public.sub_team_members FOR UPDATE USING (public.has_team_perm(team_number, 'manage_roster'::text)) WITH CHECK (public.has_team_perm(team_number, 'manage_roster'::text));

ALTER TABLE public.sub_teams ENABLE ROW LEVEL SECURITY;

CREATE POLICY sub_teams_delete ON public.sub_teams FOR DELETE USING (public.has_team_perm(team_number, 'manage_roster'::text));

CREATE POLICY sub_teams_insert ON public.sub_teams FOR INSERT WITH CHECK (public.has_team_perm(team_number, 'manage_roster'::text));

CREATE POLICY sub_teams_select ON public.sub_teams FOR SELECT USING (public.is_team_member(team_number));

CREATE POLICY sub_teams_update ON public.sub_teams FOR UPDATE USING (public.has_team_perm(team_number, 'manage_roster'::text)) WITH CHECK (public.has_team_perm(team_number, 'manage_roster'::text));

ALTER TABLE public.task_comments ENABLE ROW LEVEL SECURITY;

CREATE POLICY task_comments_delete ON public.task_comments FOR DELETE USING (((author_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM (public.project_tasks t
     JOIN public.projects p ON ((p.id = t.project_id)))
  WHERE ((t.id = task_comments.task_id) AND public.has_team_perm(p.team_number, 'manage_projects_scouting'::text))))));

CREATE POLICY task_comments_insert ON public.task_comments FOR INSERT WITH CHECK (((author_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM (public.project_tasks t
     JOIN public.projects p ON ((p.id = t.project_id)))
  WHERE ((t.id = task_comments.task_id) AND public.has_team_perm(p.team_number, 'manage_projects_scouting'::text))))));

CREATE POLICY task_comments_select ON public.task_comments FOR SELECT USING ((EXISTS ( SELECT 1
   FROM (public.project_tasks t
     JOIN public.projects p ON ((p.id = t.project_id)))
  WHERE ((t.id = task_comments.task_id) AND public.is_team_member(p.team_number)))));

CREATE POLICY tasks_delete_lead ON public.project_tasks FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = project_tasks.project_id) AND public.has_team_perm(p.team_number, 'manage_projects_scouting'::text)))));

CREATE POLICY tasks_insert_lead ON public.project_tasks FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = project_tasks.project_id) AND public.has_team_perm(p.team_number, 'manage_projects_scouting'::text)))));

CREATE POLICY tasks_select ON public.project_tasks FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = project_tasks.project_id) AND public.is_team_member(p.team_number)))));

CREATE POLICY tasks_update_lead ON public.project_tasks FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = project_tasks.project_id) AND public.has_team_perm(p.team_number, 'manage_projects_scouting'::text))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = project_tasks.project_id) AND public.has_team_perm(p.team_number, 'manage_projects_scouting'::text)))));

CREATE POLICY tasks_update_member ON public.project_tasks FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = project_tasks.project_id) AND public.is_team_member(p.team_number))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = project_tasks.project_id) AND public.is_team_member(p.team_number)))));

CREATE POLICY tasks_write_assignee ON public.project_tasks FOR UPDATE USING ((assignee_id = ( SELECT auth.uid() AS uid))) WITH CHECK (((assignee_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = project_tasks.project_id) AND public.is_team_member(p.team_number))))));

ALTER TABLE public.team_auditors ENABLE ROW LEVEL SECURITY;

CREATE POLICY team_auditors_read ON public.team_auditors FOR SELECT TO authenticated USING ((public.is_team_admin(team_number) OR (user_id = ( SELECT auth.uid() AS uid))));

ALTER TABLE public.team_claims ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.team_exports ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.team_files ENABLE ROW LEVEL SECURITY;

CREATE POLICY team_files_auditor_read ON public.team_files FOR SELECT TO authenticated USING ((public.is_team_auditor(team_number) AND (EXISTS ( SELECT 1
   FROM (public.messages m
     JOIN public.channels c ON ((c.id = m.channel_id)))
  WHERE ((m.attachment_id = team_files.id) AND (c.team_number = team_files.team_number) AND (NOT m.deleted))))));

CREATE POLICY team_files_select ON public.team_files FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM public.team_members
  WHERE ((team_members.team_number = team_files.team_number) AND (team_members.user_id = ( SELECT auth.uid() AS uid)) AND (team_members.role <> 'pending_mentor'::public.team_role)))) AND ((context <> 'chat'::text) OR public.can_read_chat_file(id))));

ALTER TABLE public.team_kiosk_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY team_kiosk_settings_read ON public.team_kiosk_settings FOR SELECT TO authenticated USING (public.is_team_member(team_number));

ALTER TABLE public.team_locations ENABLE ROW LEVEL SECURITY;

CREATE POLICY team_locations_insert ON public.team_locations FOR INSERT TO authenticated WITH CHECK ((public.is_team_adult(team_number) AND (archived_at IS NULL) AND (created_by = ( SELECT auth.uid() AS uid))));

CREATE POLICY team_locations_read ON public.team_locations FOR SELECT TO authenticated USING (public.is_team_member(team_number));

CREATE POLICY team_locations_update ON public.team_locations FOR UPDATE TO authenticated USING (public.is_team_adult(team_number)) WITH CHECK (public.is_team_adult(team_number));

ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.team_modules ENABLE ROW LEVEL SECURITY;

CREATE POLICY team_modules_member_read ON public.team_modules FOR SELECT TO authenticated USING (public.is_team_member(team_number));

ALTER TABLE public.team_open_kiosk_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.team_setup_state ENABLE ROW LEVEL SECURITY;

CREATE POLICY team_setup_state_admin_read ON public.team_setup_state FOR SELECT TO authenticated USING (public.is_team_admin(team_number));

ALTER TABLE public.team_strategic_notes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;

CREATE POLICY teams_admin_update ON public.teams FOR UPDATE USING (public.is_team_adult(team_number));

CREATE POLICY teams_member_read ON public.teams FOR SELECT TO authenticated USING (((NOT internal) OR public.is_team_member(team_number)));

CREATE POLICY teams_public_read ON public.teams FOR SELECT TO anon USING ((NOT internal));

ALTER TABLE public.votes ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;

GRANT ALL ON FUNCTION public.account_notice_kinds() TO authenticated;
GRANT ALL ON FUNCTION public.account_notice_kinds() TO service_role;

REVOKE ALL ON FUNCTION public.activate_reclaimed_team() FROM PUBLIC;
GRANT ALL ON FUNCTION public.activate_reclaimed_team() TO service_role;

REVOKE ALL ON FUNCTION public.app_min_build() FROM PUBLIC;
GRANT ALL ON FUNCTION public.app_min_build() TO authenticated;
GRANT ALL ON FUNCTION public.app_min_build() TO service_role;
GRANT ALL ON FUNCTION public.app_min_build() TO anon;

REVOKE ALL ON FUNCTION public.apply_signup_membership(p_user uuid, p_team integer, p_role public.team_role, p_via text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.apply_signup_membership(p_user uuid, p_team integer, p_role public.team_role, p_via text) TO service_role;

REVOKE ALL ON FUNCTION public.approve_team_claim(p_claim uuid, p_token text, p_ip text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.approve_team_claim(p_claim uuid, p_token text, p_ip text) TO service_role;

REVOKE ALL ON FUNCTION public.archive_channel_messages() FROM PUBLIC;
GRANT ALL ON FUNCTION public.archive_channel_messages() TO service_role;

REVOKE ALL ON FUNCTION public.archive_chat_file(p_file uuid, p_actor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.archive_chat_file(p_file uuid, p_actor uuid) TO service_role;

REVOKE ALL ON FUNCTION public.archive_message_change() FROM PUBLIC;
GRANT ALL ON FUNCTION public.archive_message_change() TO service_role;

REVOKE ALL ON FUNCTION public.attendance_pin_status() FROM PUBLIC;
GRANT ALL ON FUNCTION public.attendance_pin_status() TO authenticated;
GRANT ALL ON FUNCTION public.attendance_pin_status() TO service_role;

REVOKE ALL ON FUNCTION public.audit_message_unsend() FROM PUBLIC;
GRANT ALL ON FUNCTION public.audit_message_unsend() TO service_role;

REVOKE ALL ON FUNCTION public.audit_safety_contact_removed() FROM PUBLIC;
GRANT ALL ON FUNCTION public.audit_safety_contact_removed() TO service_role;

REVOKE ALL ON FUNCTION public.auditor_code_hash(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.auditor_code_hash(p_code text) TO service_role;

GRANT ALL ON TABLE public.auditor_invites TO service_role;

GRANT SELECT(id) ON TABLE public.auditor_invites TO authenticated;

GRANT SELECT(team_number) ON TABLE public.auditor_invites TO authenticated;

GRANT SELECT(created_at) ON TABLE public.auditor_invites TO authenticated;

GRANT SELECT(expires_at) ON TABLE public.auditor_invites TO authenticated;

GRANT SELECT(used_at) ON TABLE public.auditor_invites TO authenticated;

GRANT SELECT(revoked_at) ON TABLE public.auditor_invites TO authenticated;

REVOKE ALL ON FUNCTION public.auditor_invite_for(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.auditor_invite_for(p_code text) TO service_role;

REVOKE ALL ON FUNCTION public.auditor_signup() FROM PUBLIC;
GRANT ALL ON FUNCTION public.auditor_signup() TO service_role;

REVOKE ALL ON FUNCTION public.auditor_signup_apply() FROM PUBLIC;
GRANT ALL ON FUNCTION public.auditor_signup_apply() TO service_role;

REVOKE ALL ON FUNCTION public.auto_close_signins() FROM PUBLIC;
GRANT ALL ON FUNCTION public.auto_close_signins() TO service_role;

GRANT ALL ON FUNCTION public.block_mentor_in_channel_members() TO authenticated;
GRANT ALL ON FUNCTION public.block_mentor_in_channel_members() TO service_role;

GRANT ALL ON FUNCTION public.block_mentor_in_idea_members() TO authenticated;
GRANT ALL ON FUNCTION public.block_mentor_in_idea_members() TO service_role;

REVOKE ALL ON FUNCTION public.caller_is_auditor() FROM PUBLIC;
GRANT ALL ON FUNCTION public.caller_is_auditor() TO authenticated;
GRANT ALL ON FUNCTION public.caller_is_auditor() TO service_role;

REVOKE ALL ON FUNCTION public.caller_on_row_team(p_table text, p_row jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.caller_on_row_team(p_table text, p_row jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.caller_on_row_team(p_table text, p_row jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.can_read_chat_file(p_file uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.can_read_chat_file(p_file uuid) TO authenticated;
GRANT ALL ON FUNCTION public.can_read_chat_file(p_file uuid) TO service_role;

REVOKE ALL ON FUNCTION public.can_read_team_object(p_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.can_read_team_object(p_name text) TO authenticated;
GRANT ALL ON FUNCTION public.can_read_team_object(p_name text) TO service_role;

REVOKE ALL ON FUNCTION public.cancel_account_deletion_on_join() FROM PUBLIC;
GRANT ALL ON FUNCTION public.cancel_account_deletion_on_join() TO service_role;

GRANT ALL ON FUNCTION public.channel_feature(p_type text) TO authenticated;
GRANT ALL ON FUNCTION public.channel_feature(p_type text) TO service_role;

REVOKE ALL ON FUNCTION public.check_content_keywords() FROM PUBLIC;
GRANT ALL ON FUNCTION public.check_content_keywords() TO service_role;

REVOKE ALL ON FUNCTION public.check_orphan() FROM PUBLIC;
GRANT ALL ON FUNCTION public.check_orphan() TO service_role;

REVOKE ALL ON FUNCTION public.checkin_candidates() FROM PUBLIC;
GRANT ALL ON FUNCTION public.checkin_candidates() TO service_role;

REVOKE ALL ON FUNCTION public.checkin_token_for(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.checkin_token_for(p_user uuid) TO service_role;

REVOKE ALL ON FUNCTION public.checkin_unsubscribe(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.checkin_unsubscribe(p_token text) TO service_role;

REVOKE ALL ON FUNCTION public.claim_review_on_confirm() FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_review_on_confirm() TO service_role;

REVOKE ALL ON FUNCTION public.cleanup_on_team_member_removed() FROM PUBLIC;
GRANT ALL ON FUNCTION public.cleanup_on_team_member_removed() TO service_role;

REVOKE ALL ON FUNCTION public.clear_build_log_project_ref() FROM PUBLIC;
GRANT ALL ON FUNCTION public.clear_build_log_project_ref() TO service_role;

REVOKE ALL ON FUNCTION public.clear_event_replay(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.clear_event_replay(p_team integer) TO authenticated;
GRANT ALL ON FUNCTION public.clear_event_replay(p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.clear_reactions_on_unsend() FROM PUBLIC;
GRANT ALL ON FUNCTION public.clear_reactions_on_unsend() TO service_role;

REVOKE ALL ON FUNCTION public.clear_student_lead_on_role_change() FROM PUBLIC;
GRANT ALL ON FUNCTION public.clear_student_lead_on_role_change() TO service_role;

REVOKE ALL ON FUNCTION public.clock_in_with_code(p_code text, p_location uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.clock_in_with_code(p_code text, p_location uuid) TO authenticated;
GRANT ALL ON FUNCTION public.clock_in_with_code(p_code text, p_location uuid) TO service_role;

REVOKE ALL ON FUNCTION public.close_due_meetings() FROM PUBLIC;
GRANT ALL ON FUNCTION public.close_due_meetings() TO service_role;

REVOKE ALL ON FUNCTION public.close_due_open_signins(p_team integer, p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.close_due_open_signins(p_team integer, p_user uuid) TO service_role;

REVOKE ALL ON FUNCTION public.content_keyword_category(t text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.content_keyword_category(t text) TO service_role;

REVOKE ALL ON FUNCTION public.create_auditor_invite(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_auditor_invite(p_team integer) TO authenticated;
GRANT ALL ON FUNCTION public.create_auditor_invite(p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.day_plan_member_removed() FROM PUBLIC;
GRANT ALL ON FUNCTION public.day_plan_member_removed() TO service_role;

REVOKE ALL ON FUNCTION public.day_plan_people_check() FROM PUBLIC;
GRANT ALL ON FUNCTION public.day_plan_people_check() TO service_role;

REVOKE ALL ON FUNCTION public.discard_form_draft(p_team integer, p_season integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.discard_form_draft(p_team integer, p_season integer) TO authenticated;
GRANT ALL ON FUNCTION public.discard_form_draft(p_team integer, p_season integer) TO service_role;

REVOKE ALL ON FUNCTION public.drop_student_notice_when_off() FROM PUBLIC;
GRANT ALL ON FUNCTION public.drop_student_notice_when_off() TO service_role;

REVOKE ALL ON FUNCTION public.enforce_assignment_scout_dismiss() FROM PUBLIC;
GRANT ALL ON FUNCTION public.enforce_assignment_scout_dismiss() TO service_role;

REVOKE ALL ON FUNCTION public.enforce_client_columns() FROM PUBLIC;
GRANT ALL ON FUNCTION public.enforce_client_columns() TO service_role;

REVOKE ALL ON FUNCTION public.enforce_invite_link_cap() FROM PUBLIC;
GRANT ALL ON FUNCTION public.enforce_invite_link_cap() TO service_role;

REVOKE ALL ON FUNCTION public.event_replay_allowed(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.event_replay_allowed(p_team integer) TO authenticated;
GRANT ALL ON FUNCTION public.event_replay_allowed(p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.event_replay_internal_only() FROM PUBLIC;
GRANT ALL ON FUNCTION public.event_replay_internal_only() TO service_role;

REVOKE ALL ON FUNCTION public.expire_kiosk_sessions() FROM PUBLIC;
GRANT ALL ON FUNCTION public.expire_kiosk_sessions() TO service_role;

REVOKE ALL ON FUNCTION public.force_pending_on_insert() FROM PUBLIC;
GRANT ALL ON FUNCTION public.force_pending_on_insert() TO service_role;

REVOKE ALL ON FUNCTION public.get_scout_signing_key() FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_scout_signing_key() TO authenticated;
GRANT ALL ON FUNCTION public.get_scout_signing_key() TO service_role;

GRANT ALL ON FUNCTION public.guard_current_member() TO authenticated;
GRANT ALL ON FUNCTION public.guard_current_member() TO service_role;

GRANT ALL ON FUNCTION public.guard_member_not_auditor() TO authenticated;
GRANT ALL ON FUNCTION public.guard_member_not_auditor() TO service_role;

REVOKE ALL ON FUNCTION public.guard_orphaned_team() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_orphaned_team() TO service_role;

REVOKE ALL ON FUNCTION public.guard_safety_contact() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_safety_contact() TO service_role;

REVOKE ALL ON FUNCTION public.guard_safety_flag_update() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_safety_flag_update() TO service_role;

REVOKE ALL ON FUNCTION public.guard_safety_outside_contact() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_safety_outside_contact() TO service_role;

REVOKE ALL ON FUNCTION public.guard_task_member_update() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_task_member_update() TO service_role;

GRANT ALL ON FUNCTION public.guard_team_auditor() TO authenticated;
GRANT ALL ON FUNCTION public.guard_team_auditor() TO service_role;

REVOKE ALL ON FUNCTION public.guard_team_member_access() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_team_member_access() TO service_role;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;
GRANT ALL ON FUNCTION public.handle_new_user() TO service_role;

REVOKE ALL ON FUNCTION public.handle_owner_account_deletion() FROM PUBLIC;
GRANT ALL ON FUNCTION public.handle_owner_account_deletion() TO service_role;

REVOKE ALL ON FUNCTION public.has_team_perm(p_team integer, p_perm text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.has_team_perm(p_team integer, p_perm text) TO authenticated;
GRANT ALL ON FUNCTION public.has_team_perm(p_team integer, p_perm text) TO service_role;

REVOKE ALL ON FUNCTION public.hide_history_on_team_reset() FROM PUBLIC;
GRANT ALL ON FUNCTION public.hide_history_on_team_reset() TO service_role;

REVOKE ALL ON FUNCTION public.import_scouting_entries(p_entries jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.import_scouting_entries(p_entries jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.import_scouting_entries(p_entries jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.is_channel_auditor(p_channel uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_channel_auditor(p_channel uuid) TO authenticated;
GRANT ALL ON FUNCTION public.is_channel_auditor(p_channel uuid) TO service_role;

REVOKE ALL ON FUNCTION public.is_channel_member(p_channel_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_channel_member(p_channel_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.is_channel_member(p_channel_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.is_channel_sender(p_channel_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_channel_sender(p_channel_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.is_channel_sender(p_channel_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.is_idea_editor(p_team_number integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_idea_editor(p_team_number integer) TO authenticated;
GRANT ALL ON FUNCTION public.is_idea_editor(p_team_number integer) TO service_role;

REVOKE ALL ON FUNCTION public.is_safety_contact(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_safety_contact(p_team integer) TO authenticated;
GRANT ALL ON FUNCTION public.is_safety_contact(p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.is_team_admin(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_team_admin(p_team integer) TO service_role;
GRANT ALL ON FUNCTION public.is_team_admin(p_team integer) TO authenticated;

REVOKE ALL ON FUNCTION public.is_team_adult(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_team_adult(p_team integer) TO authenticated;
GRANT ALL ON FUNCTION public.is_team_adult(p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.is_team_auditor(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_team_auditor(p_team integer) TO authenticated;
GRANT ALL ON FUNCTION public.is_team_auditor(p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.is_team_member(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_team_member(p_team integer) TO service_role;
GRANT ALL ON FUNCTION public.is_team_member(p_team integer) TO authenticated;

GRANT ALL ON FUNCTION public.join_code_canon(p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.join_code_canon(p_code text) TO service_role;
GRANT ALL ON FUNCTION public.join_code_canon(p_code text) TO anon;

REVOKE ALL ON FUNCTION public.keep_archived_file() FROM PUBLIC;
GRANT ALL ON FUNCTION public.keep_archived_file() TO service_role;

REVOKE ALL ON FUNCTION public.kiosk_end(p_kiosk uuid, p_actor uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_end(p_kiosk uuid, p_actor uuid, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.kiosk_exit_failed(p_kiosk uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_exit_failed(p_kiosk uuid) TO service_role;

REVOKE ALL ON FUNCTION public.kiosk_info(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_info(p_token text) TO authenticated;
GRANT ALL ON FUNCTION public.kiosk_info(p_token text) TO service_role;
GRANT ALL ON FUNCTION public.kiosk_info(p_token text) TO anon;

REVOKE ALL ON FUNCTION public.kiosk_location_check() FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_location_check() TO service_role;

REVOKE ALL ON FUNCTION public.kiosk_location_list(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_location_list(p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.kiosk_lookup(p_token text, OUT kiosk_id uuid, OUT team_number integer, OUT meeting_id uuid, OUT state text, OUT opens_at timestamp with time zone, OUT closes_at timestamp with time zone, OUT meeting_title text, OUT require_pin boolean, OUT mode text, OUT expires_at timestamp with time zone, OUT location_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_lookup(p_token text, OUT kiosk_id uuid, OUT team_number integer, OUT meeting_id uuid, OUT state text, OUT opens_at timestamp with time zone, OUT closes_at timestamp with time zone, OUT meeting_title text, OUT require_pin boolean, OUT mode text, OUT expires_at timestamp with time zone, OUT location_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.kiosk_mode_check() FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_mode_check() TO service_role;

REVOKE ALL ON FUNCTION public.kiosk_renew_open(p_kiosk uuid, p_actor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_renew_open(p_kiosk uuid, p_actor uuid) TO service_role;

REVOKE ALL ON FUNCTION public.kiosk_search(p_token text, p_query text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_search(p_token text, p_query text) TO authenticated;
GRANT ALL ON FUNCTION public.kiosk_search(p_token text, p_query text) TO service_role;
GRANT ALL ON FUNCTION public.kiosk_search(p_token text, p_query text) TO anon;

REVOKE ALL ON FUNCTION public.kiosk_sign(p_token text, p_user uuid, p_action text, p_pin text, p_location uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_sign(p_token text, p_user uuid, p_action text, p_pin text, p_location uuid) TO authenticated;
GRANT ALL ON FUNCTION public.kiosk_sign(p_token text, p_user uuid, p_action text, p_pin text, p_location uuid) TO service_role;
GRANT ALL ON FUNCTION public.kiosk_sign(p_token text, p_user uuid, p_action text, p_pin text, p_location uuid) TO anon;

REVOKE ALL ON FUNCTION public.kiosk_start(p_meeting uuid, p_location uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_start(p_meeting uuid, p_location uuid) TO authenticated;
GRANT ALL ON FUNCTION public.kiosk_start(p_meeting uuid, p_location uuid) TO service_role;

REVOKE ALL ON FUNCTION public.kiosk_start_location(p_team integer, p_location uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_start_location(p_team integer, p_location uuid) TO service_role;

REVOKE ALL ON FUNCTION public.kiosk_start_open(p_team integer, p_location uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_start_open(p_team integer, p_location uuid) TO authenticated;
GRANT ALL ON FUNCTION public.kiosk_start_open(p_team integer, p_location uuid) TO service_role;

REVOKE ALL ON FUNCTION public.kiosk_stop(p_kiosk uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_stop(p_kiosk uuid) TO authenticated;
GRANT ALL ON FUNCTION public.kiosk_stop(p_kiosk uuid) TO service_role;

REVOKE ALL ON FUNCTION public.kiosk_student_picks(p_team integer, p_kiosk_location uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_student_picks(p_team integer, p_kiosk_location uuid) TO service_role;

REVOKE ALL ON FUNCTION public.kiosk_window(p_starts timestamp with time zone, p_started timestamp with time zone, p_ends timestamp with time zone, OUT opens_at timestamp with time zone, OUT closes_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.kiosk_window(p_starts timestamp with time zone, p_started timestamp with time zone, p_ends timestamp with time zone, OUT opens_at timestamp with time zone, OUT closes_at timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.location_choice(p_team integer, p_location uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.location_choice(p_team integer, p_location uuid) TO service_role;

REVOKE ALL ON FUNCTION public.lock_decided_hour_adjustment() FROM PUBLIC;
GRANT ALL ON FUNCTION public.lock_decided_hour_adjustment() TO service_role;

REVOKE ALL ON FUNCTION public.log_hour_adjustment() FROM PUBLIC;
GRANT ALL ON FUNCTION public.log_hour_adjustment() TO service_role;

REVOKE ALL ON FUNCTION public.maintain_build_log_comment_count() FROM PUBLIC;
GRANT ALL ON FUNCTION public.maintain_build_log_comment_count() TO service_role;

REVOKE ALL ON FUNCTION public.maintain_build_log_comment_reply_count() FROM PUBLIC;
GRANT ALL ON FUNCTION public.maintain_build_log_comment_reply_count() TO service_role;

REVOKE ALL ON FUNCTION public.maintain_build_log_comment_vote_count() FROM PUBLIC;
GRANT ALL ON FUNCTION public.maintain_build_log_comment_vote_count() TO service_role;

REVOKE ALL ON FUNCTION public.maintain_build_log_like_count() FROM PUBLIC;
GRANT ALL ON FUNCTION public.maintain_build_log_like_count() TO service_role;

REVOKE ALL ON FUNCTION public.maintain_comment_count() FROM PUBLIC;
GRANT ALL ON FUNCTION public.maintain_comment_count() TO service_role;

REVOKE ALL ON FUNCTION public.maintain_idea_comment_count() FROM PUBLIC;
GRANT ALL ON FUNCTION public.maintain_idea_comment_count() TO service_role;

REVOKE ALL ON FUNCTION public.maintain_idea_link_count() FROM PUBLIC;
GRANT ALL ON FUNCTION public.maintain_idea_link_count() TO service_role;

REVOKE ALL ON FUNCTION public.match_form_problem(p jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.match_form_problem(p jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.match_form_problem(p jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.match_form_text(p jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.match_form_text(p jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.match_form_versions_guard() FROM PUBLIC;
GRANT ALL ON FUNCTION public.match_form_versions_guard() TO service_role;

GRANT SELECT ON TABLE public.meetings TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.meetings TO authenticated;
GRANT ALL ON TABLE public.meetings TO service_role;



GRANT UPDATE(title) ON TABLE public.meetings TO authenticated;

GRANT UPDATE(starts_at) ON TABLE public.meetings TO authenticated;

GRANT UPDATE(ends_at) ON TABLE public.meetings TO authenticated;

GRANT UPDATE(recurrence_rule) ON TABLE public.meetings TO authenticated;

GRANT UPDATE(season) ON TABLE public.meetings TO authenticated;

GRANT UPDATE(closed_at) ON TABLE public.meetings TO authenticated;



GRANT UPDATE(rsvp_enabled) ON TABLE public.meetings TO authenticated;

GRANT UPDATE(rsvp_closes_at) ON TABLE public.meetings TO authenticated;

GRANT UPDATE(auto_close_at_end) ON TABLE public.meetings TO authenticated;

GRANT UPDATE(started_at) ON TABLE public.meetings TO authenticated;

REVOKE ALL ON FUNCTION public.meeting_close_time(m public.meetings) FROM PUBLIC;
GRANT ALL ON FUNCTION public.meeting_close_time(m public.meetings) TO service_role;

REVOKE ALL ON FUNCTION public.meeting_sign_out_all(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.meeting_sign_out_all(p_meeting uuid) TO authenticated;
GRANT ALL ON FUNCTION public.meeting_sign_out_all(p_meeting uuid) TO service_role;

REVOKE ALL ON FUNCTION public.member_display_names(p_ids uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.member_display_names(p_ids uuid[]) TO authenticated;
GRANT ALL ON FUNCTION public.member_display_names(p_ids uuid[]) TO service_role;

REVOKE ALL ON FUNCTION public.membership_on_confirm() FROM PUBLIC;
GRANT ALL ON FUNCTION public.membership_on_confirm() TO service_role;

REVOKE ALL ON FUNCTION public.message_archive_file(p_team integer, p_archive_ids uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.message_archive_file(p_team integer, p_archive_ids uuid[]) TO service_role;

REVOKE ALL ON FUNCTION public.message_archive_list(p_team integer, p_before timestamp with time zone, p_limit integer, p_before_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.message_archive_list(p_team integer, p_before timestamp with time zone, p_limit integer, p_before_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.message_archive_list(p_team integer, p_before timestamp with time zone, p_limit integer, p_before_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.module_caller_ok(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.module_caller_ok(p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.module_on_build_comment(p_comment uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.module_on_build_comment(p_comment uuid) TO authenticated;
GRANT ALL ON FUNCTION public.module_on_build_comment(p_comment uuid) TO service_role;

REVOKE ALL ON FUNCTION public.module_on_build_entry(p_entry uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.module_on_build_entry(p_entry uuid) TO authenticated;
GRANT ALL ON FUNCTION public.module_on_build_entry(p_entry uuid) TO service_role;

REVOKE ALL ON FUNCTION public.module_on_channel(p_channel uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.module_on_channel(p_channel uuid) TO authenticated;
GRANT ALL ON FUNCTION public.module_on_channel(p_channel uuid) TO service_role;

REVOKE ALL ON FUNCTION public.module_on_idea_card(p_card uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.module_on_idea_card(p_card uuid) TO authenticated;
GRANT ALL ON FUNCTION public.module_on_idea_card(p_card uuid) TO service_role;

REVOKE ALL ON FUNCTION public.module_on_meeting(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.module_on_meeting(p_meeting uuid) TO authenticated;
GRANT ALL ON FUNCTION public.module_on_meeting(p_meeting uuid) TO service_role;

REVOKE ALL ON FUNCTION public.module_on_message(p_message uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.module_on_message(p_message uuid) TO authenticated;
GRANT ALL ON FUNCTION public.module_on_message(p_message uuid) TO service_role;

REVOKE ALL ON FUNCTION public.module_on_poll(p_poll uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.module_on_poll(p_poll uuid) TO authenticated;
GRANT ALL ON FUNCTION public.module_on_poll(p_poll uuid) TO service_role;

REVOKE ALL ON FUNCTION public.module_on_poll_parts(p_channel uuid, p_announcement uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.module_on_poll_parts(p_channel uuid, p_announcement uuid) TO authenticated;
GRANT ALL ON FUNCTION public.module_on_poll_parts(p_channel uuid, p_announcement uuid) TO service_role;

REVOKE ALL ON FUNCTION public.module_on_project(p_project uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.module_on_project(p_project uuid) TO authenticated;
GRANT ALL ON FUNCTION public.module_on_project(p_project uuid) TO service_role;

REVOKE ALL ON FUNCTION public.module_on_task(p_task uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.module_on_task(p_task uuid) TO authenticated;
GRANT ALL ON FUNCTION public.module_on_task(p_task uuid) TO service_role;

REVOKE ALL ON FUNCTION public.module_on_team_file(p_team integer, p_context text, p_context_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.module_on_team_file(p_team integer, p_context text, p_context_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.module_on_team_file(p_team integer, p_context text, p_context_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.my_auditor_team() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_auditor_team() TO authenticated;
GRANT ALL ON FUNCTION public.my_auditor_team() TO service_role;

REVOKE ALL ON FUNCTION public.my_student_notices_hidden(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_student_notices_hidden(p_team integer) TO authenticated;
GRANT ALL ON FUNCTION public.my_student_notices_hidden(p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.new_join_code() FROM PUBLIC;
GRANT ALL ON FUNCTION public.new_join_code() TO service_role;

REVOKE ALL ON FUNCTION public.notify_added_to_sub_team() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_added_to_sub_team() TO service_role;

REVOKE ALL ON FUNCTION public.notify_hours_decided() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_hours_decided() TO service_role;

REVOKE ALL ON FUNCTION public.notify_permissions_changed() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_permissions_changed() TO service_role;

REVOKE ALL ON FUNCTION public.notify_project_added() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_project_added() TO service_role;

REVOKE ALL ON FUNCTION public.notify_project_status_changed() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_project_status_changed() TO service_role;

REVOKE ALL ON FUNCTION public.notify_removed_from_sub_team() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_removed_from_sub_team() TO service_role;

REVOKE ALL ON FUNCTION public.notify_role_changed() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_role_changed() TO service_role;

REVOKE ALL ON FUNCTION public.notify_scout_assigned() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_scout_assigned() TO service_role;

REVOKE ALL ON FUNCTION public.notify_task_added() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_task_added() TO service_role;

REVOKE ALL ON FUNCTION public.notify_team_on_announcement() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_team_on_announcement() TO service_role;

REVOKE ALL ON FUNCTION public.notify_team_on_meeting() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_team_on_meeting() TO service_role;

REVOKE ALL ON FUNCTION public.on_team_member_insert() FROM PUBLIC;
GRANT ALL ON FUNCTION public.on_team_member_insert() TO service_role;

REVOKE ALL ON FUNCTION public.on_team_member_role_change() FROM PUBLIC;
GRANT ALL ON FUNCTION public.on_team_member_role_change() TO service_role;

REVOKE ALL ON FUNCTION public.open_hours_meeting(p_team integer, p_by uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.open_hours_meeting(p_team integer, p_by uuid) TO service_role;

REVOKE ALL ON FUNCTION public.open_kiosk_settings_of(p_team integer, OUT cutoff_local time without time zone, OUT max_minutes integer, OUT forgot_policy text, OUT window_days smallint[], OUT window_from time without time zone, OUT window_until time without time zone, OUT tz text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.open_kiosk_settings_of(p_team integer, OUT cutoff_local time without time zone, OUT max_minutes integer, OUT forgot_policy text, OUT window_days smallint[], OUT window_from time without time zone, OUT window_until time without time zone, OUT tz text) TO service_role;

REVOKE ALL ON FUNCTION public.open_window_allows(p_team integer, p_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.open_window_allows(p_team integer, p_at timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.poll_vote_delete_emptied() FROM PUBLIC;
GRANT ALL ON FUNCTION public.poll_vote_delete_emptied() TO service_role;

REVOKE ALL ON FUNCTION public.poll_vote_skip_empty_insert() FROM PUBLIC;
GRANT ALL ON FUNCTION public.poll_vote_skip_empty_insert() TO service_role;

REVOKE ALL ON FUNCTION public.protect_claim_review_fields() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_claim_review_fields() TO service_role;

REVOKE ALL ON FUNCTION public.protect_contract_end_date() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_contract_end_date() TO service_role;

REVOKE ALL ON FUNCTION public.protect_general_sub_team() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_general_sub_team() TO service_role;

REVOKE ALL ON FUNCTION public.protect_idea_card_columns() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_idea_card_columns() TO service_role;

REVOKE ALL ON FUNCTION public.protect_invite_redemptions_count() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_invite_redemptions_count() TO service_role;

REVOKE ALL ON FUNCTION public.protect_meeting_closed_at() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_meeting_closed_at() TO service_role;

REVOKE ALL ON FUNCTION public.protect_poll_content() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_poll_content() TO service_role;

REVOKE ALL ON FUNCTION public.protect_profile_age_verified_at() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_profile_age_verified_at() TO service_role;

REVOKE ALL ON FUNCTION public.protect_profile_is_admin() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_profile_is_admin() TO service_role;

REVOKE ALL ON FUNCTION public.protect_signin_columns() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_signin_columns() TO service_role;

REVOKE ALL ON FUNCTION public.protect_team_admin_row() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_team_admin_row() TO service_role;

REVOKE ALL ON FUNCTION public.publish_form_version(p_team integer, p_season integer, p_expected timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.publish_form_version(p_team integer, p_season integer, p_expected timestamp with time zone) TO authenticated;
GRANT ALL ON FUNCTION public.publish_form_version(p_team integer, p_season integer, p_expected timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.purge_client_errors() FROM PUBLIC;
GRANT ALL ON FUNCTION public.purge_client_errors() TO service_role;

REVOKE ALL ON FUNCTION public.purge_false_alarm_flags() FROM PUBLIC;
GRANT ALL ON FUNCTION public.purge_false_alarm_flags() TO service_role;

REVOKE ALL ON FUNCTION public.purge_message_archive() FROM PUBLIC;
GRANT ALL ON FUNCTION public.purge_message_archive() TO service_role;

REVOKE ALL ON FUNCTION public.raise_safety_flag(p_team integer, p_user uuid, p_category text, p_phrase text, p_text text, p_source_table text, p_source_id uuid, p_source_column text, p_context jsonb, p_blocked boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.raise_safety_flag(p_team integer, p_user uuid, p_category text, p_phrase text, p_text text, p_source_table text, p_source_id uuid, p_source_column text, p_context jsonb, p_blocked boolean) TO service_role;

REVOKE ALL ON FUNCTION public.realtime_broadcast_change() FROM PUBLIC;
GRANT ALL ON FUNCTION public.realtime_broadcast_change() TO service_role;

REVOKE ALL ON FUNCTION public.realtime_topic_allowed(p_topic text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.realtime_topic_allowed(p_topic text) TO authenticated;
GRANT ALL ON FUNCTION public.realtime_topic_allowed(p_topic text) TO service_role;

REVOKE ALL ON FUNCTION public.record_client_error(p_fingerprint text, p_type text, p_message text, p_frames text, p_route text, p_build text, p_browser text, p_os text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_client_error(p_fingerprint text, p_type text, p_message text, p_frames text, p_route text, p_build text, p_browser text, p_os text) TO service_role;

REVOKE ALL ON FUNCTION public.record_membership_history() FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_membership_history() TO service_role;

REVOKE ALL ON FUNCTION public.record_scheduled_call_results() FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_scheduled_call_results() TO service_role;

REVOKE ALL ON FUNCTION public.redact_old_audit_ips() FROM PUBLIC;
GRANT ALL ON FUNCTION public.redact_old_audit_ips() TO service_role;

REVOKE ALL ON FUNCTION public.redeem_auditor_invite(p_code text, p_adult boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.redeem_auditor_invite(p_code text, p_adult boolean) TO authenticated;
GRANT ALL ON FUNCTION public.redeem_auditor_invite(p_code text, p_adult boolean) TO service_role;

REVOKE ALL ON FUNCTION public.refuse_form_change_when_off() FROM PUBLIC;
GRANT ALL ON FUNCTION public.refuse_form_change_when_off() TO service_role;

REVOKE ALL ON FUNCTION public.refuse_internal_team_claim() FROM PUBLIC;
GRANT ALL ON FUNCTION public.refuse_internal_team_claim() TO service_role;

REVOKE ALL ON FUNCTION public.refuse_when_module_off() FROM PUBLIC;
GRANT ALL ON FUNCTION public.refuse_when_module_off() TO service_role;

REVOKE ALL ON FUNCTION public.remove_auditor(p_team integer, p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.remove_auditor(p_team integer, p_user uuid) TO authenticated;
GRANT ALL ON FUNCTION public.remove_auditor(p_team integer, p_user uuid) TO service_role;

REVOKE ALL ON FUNCTION public.require_age_attestation() FROM PUBLIC;
GRANT ALL ON FUNCTION public.require_age_attestation() TO service_role;

REVOKE ALL ON FUNCTION public.review_open_signin(p_signin uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.review_open_signin(p_signin uuid) TO authenticated;
GRANT ALL ON FUNCTION public.review_open_signin(p_signin uuid) TO service_role;

REVOKE ALL ON FUNCTION public.revoke_auditor_invite(p_invite uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.revoke_auditor_invite(p_invite uuid) TO authenticated;
GRANT ALL ON FUNCTION public.revoke_auditor_invite(p_invite uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC;
GRANT ALL ON FUNCTION public.rls_auto_enable() TO service_role;

REVOKE ALL ON FUNCTION public.rotate_scout_key_on_password() FROM PUBLIC;
GRANT ALL ON FUNCTION public.rotate_scout_key_on_password() TO service_role;

REVOKE ALL ON FUNCTION public.rotate_scout_key_on_signout() FROM PUBLIC;
GRANT ALL ON FUNCTION public.rotate_scout_key_on_signout() TO service_role;

REVOKE ALL ON FUNCTION public.run_scheduled(p_fn text, p_mode text, p_timeout_ms integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.run_scheduled(p_fn text, p_mode text, p_timeout_ms integer) TO service_role;

REVOKE ALL ON FUNCTION public.safety_alert_now() FROM PUBLIC;
GRANT ALL ON FUNCTION public.safety_alert_now() TO service_role;

REVOKE ALL ON FUNCTION public.safety_contact_ids(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.safety_contact_ids(p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.safety_phrase_list() FROM PUBLIC;
GRANT ALL ON FUNCTION public.safety_phrase_list() TO service_role;

REVOKE ALL ON FUNCTION public.safety_row_context(p_table text, p_row jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.safety_row_context(p_table text, p_row jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.safety_squeeze(words text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.safety_squeeze(words text[]) TO service_role;

REVOKE ALL ON FUNCTION public.safety_text_check(t text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.safety_text_check(t text) TO service_role;

REVOKE ALL ON FUNCTION public.safety_words(t text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.safety_words(t text) TO service_role;

REVOKE ALL ON FUNCTION public.save_form_draft(p_team integer, p_season integer, p_fields jsonb, p_expected timestamp with time zone, p_based_on_version uuid, p_based_on_template uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_form_draft(p_team integer, p_season integer, p_fields jsonb, p_expected timestamp with time zone, p_based_on_version uuid, p_based_on_template uuid) TO authenticated;
GRANT ALL ON FUNCTION public.save_form_draft(p_team integer, p_season integer, p_fields jsonb, p_expected timestamp with time zone, p_based_on_version uuid, p_based_on_template uuid) TO service_role;

GRANT ALL ON FUNCTION public.schedule_auditor_account_deletion() TO authenticated;
GRANT ALL ON FUNCTION public.schedule_auditor_account_deletion() TO service_role;

REVOKE ALL ON FUNCTION public.schedule_deletion_on_claim_declined() FROM PUBLIC;
GRANT ALL ON FUNCTION public.schedule_deletion_on_claim_declined() TO service_role;

REVOKE ALL ON FUNCTION public.schedule_teamless_account_deletion() FROM PUBLIC;
GRANT ALL ON FUNCTION public.schedule_teamless_account_deletion() TO service_role;

REVOKE ALL ON FUNCTION public.scheduled_call_failures(p_since timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.scheduled_call_failures(p_since timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.scouting_entries_form_version_check() FROM PUBLIC;
GRANT ALL ON FUNCTION public.scouting_entries_form_version_check() TO service_role;

REVOKE ALL ON FUNCTION public.scouting_entries_lock_identity() FROM PUBLIC;
GRANT ALL ON FUNCTION public.scouting_entries_lock_identity() TO service_role;

REVOKE ALL ON FUNCTION public.season_rollover(p_team_number integer, p_season integer, p_dry_run boolean, p_title text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.season_rollover(p_team_number integer, p_season integer, p_dry_run boolean, p_title text) TO service_role;

REVOKE ALL ON FUNCTION public.set_attendance_pin(p_pin text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_attendance_pin(p_pin text) TO authenticated;
GRANT ALL ON FUNCTION public.set_attendance_pin(p_pin text) TO service_role;

REVOKE ALL ON FUNCTION public.set_build_log_snapshots() FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_build_log_snapshots() TO service_role;

REVOKE ALL ON FUNCTION public.set_event_replay(p_team integer, p_event_key text, p_as_team integer, p_starts_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_event_replay(p_team integer, p_event_key text, p_as_team integer, p_starts_at timestamp with time zone) TO authenticated;
GRANT ALL ON FUNCTION public.set_event_replay(p_team integer, p_event_key text, p_as_team integer, p_starts_at timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.set_kiosk_location_pick(p_team integer, p_on boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_kiosk_location_pick(p_team integer, p_on boolean) TO authenticated;
GRANT ALL ON FUNCTION public.set_kiosk_location_pick(p_team integer, p_on boolean) TO service_role;

REVOKE ALL ON FUNCTION public.set_kiosk_require_pin(p_team integer, p_on boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_kiosk_require_pin(p_team integer, p_on boolean) TO authenticated;
GRANT ALL ON FUNCTION public.set_kiosk_require_pin(p_team integer, p_on boolean) TO service_role;

REVOKE ALL ON FUNCTION public.set_open_kiosk_settings(p_team integer, p_cutoff time without time zone, p_max_minutes integer, p_policy text, p_window_days smallint[], p_window_from time without time zone, p_window_until time without time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_open_kiosk_settings(p_team integer, p_cutoff time without time zone, p_max_minutes integer, p_policy text, p_window_days smallint[], p_window_from time without time zone, p_window_until time without time zone) TO authenticated;
GRANT ALL ON FUNCTION public.set_open_kiosk_settings(p_team integer, p_cutoff time without time zone, p_max_minutes integer, p_policy text, p_window_days smallint[], p_window_from time without time zone, p_window_until time without time zone) TO service_role;

REVOKE ALL ON FUNCTION public.set_part_request_project_snapshot() FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_part_request_project_snapshot() TO service_role;

REVOKE ALL ON FUNCTION public.set_setup_checklist_dismissed(p_team integer, p_dismissed boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_setup_checklist_dismissed(p_team integer, p_dismissed boolean) TO authenticated;
GRANT ALL ON FUNCTION public.set_setup_checklist_dismissed(p_team integer, p_dismissed boolean) TO service_role;

REVOKE ALL ON FUNCTION public.set_team_features(p_team integer, p_changes jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_team_features(p_team integer, p_changes jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.set_team_features(p_team integer, p_changes jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.set_team_module(p_team integer, p_module text, p_on boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_team_module(p_team integer, p_module text, p_on boolean) TO authenticated;
GRANT ALL ON FUNCTION public.set_team_module(p_team integer, p_module text, p_on boolean) TO service_role;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.shop_day_bounds(p_team integer, p_at timestamp with time zone, OUT starts_at timestamp with time zone, OUT ends_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.shop_day_bounds(p_team integer, p_at timestamp with time zone, OUT starts_at timestamp with time zone, OUT ends_at timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.signin_flag_phone_close() FROM PUBLIC;
GRANT ALL ON FUNCTION public.signin_flag_phone_close() TO service_role;

REVOKE ALL ON FUNCTION public.signin_location_fill() FROM PUBLIC;
GRANT ALL ON FUNCTION public.signin_location_fill() TO service_role;

REVOKE ALL ON FUNCTION public.signin_open_hours_exclusive() FROM PUBLIC;
GRANT ALL ON FUNCTION public.signin_open_hours_exclusive() TO service_role;

REVOKE ALL ON FUNCTION public.signin_review_on_fix() FROM PUBLIC;
GRANT ALL ON FUNCTION public.signin_review_on_fix() TO service_role;

REVOKE ALL ON FUNCTION public.student_notices_on_raw(p_team integer, p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.student_notices_on_raw(p_team integer, p_user uuid) TO service_role;

REVOKE ALL ON FUNCTION public.sync_general_membership_on_change() FROM PUBLIC;
GRANT ALL ON FUNCTION public.sync_general_membership_on_change() TO service_role;

REVOKE ALL ON FUNCTION public.team_any_on(p_team integer, p_keys text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_any_on(p_team integer, p_keys text[]) TO authenticated;
GRANT ALL ON FUNCTION public.team_any_on(p_team integer, p_keys text[]) TO service_role;

REVOKE ALL ON FUNCTION public.team_any_on_raw(p_team integer, p_keys text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_any_on_raw(p_team integer, p_keys text[]) TO service_role;

REVOKE ALL ON FUNCTION public.team_auditor_count(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_auditor_count(p_team integer) TO authenticated;
GRANT ALL ON FUNCTION public.team_auditor_count(p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.team_cascade_edges() FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_cascade_edges() TO service_role;

REVOKE ALL ON FUNCTION public.team_export_data(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_export_data(p_team integer) TO service_role;

GRANT ALL ON FUNCTION public.team_feature_keys() TO authenticated;
GRANT ALL ON FUNCTION public.team_feature_keys() TO service_role;

GRANT ALL ON FUNCTION public.team_file_features(p_context text) TO authenticated;
GRANT ALL ON FUNCTION public.team_file_features(p_context text) TO service_role;

REVOKE ALL ON FUNCTION public.team_file_on_raw(p_team integer, p_context text, p_context_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_file_on_raw(p_team integer, p_context text, p_context_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.team_has_rows(p_table text, p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_has_rows(p_table text, p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.team_is_read_only(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_is_read_only(p_team integer) TO authenticated;
GRANT ALL ON FUNCTION public.team_is_read_only(p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.team_locations_limit() FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_locations_limit() TO service_role;

GRANT ALL ON FUNCTION public.team_member_role_model_perms() TO authenticated;
GRANT ALL ON FUNCTION public.team_member_role_model_perms() TO service_role;

REVOKE ALL ON FUNCTION public.team_module_on(p_team integer, p_module text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_module_on(p_team integer, p_module text) TO authenticated;
GRANT ALL ON FUNCTION public.team_module_on(p_team integer, p_module text) TO service_role;

REVOKE ALL ON FUNCTION public.team_module_on_raw(p_team integer, p_module text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_module_on_raw(p_team integer, p_module text) TO service_role;

REVOKE ALL ON FUNCTION public.team_of_row(p_table text, p_row jsonb, p_depth integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_of_row(p_table text, p_row jsonb, p_depth integer) TO service_role;

REVOKE ALL ON FUNCTION public.team_owned_tables(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_owned_tables(p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.team_storage_objects(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_storage_objects(p_team integer) TO service_role;

REVOKE ALL ON FUNCTION public.team_unconfirmed_signups(p_team integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_unconfirmed_signups(p_team integer) TO authenticated;
GRANT ALL ON FUNCTION public.team_unconfirmed_signups(p_team integer) TO service_role;

GRANT ALL ON FUNCTION public.team_wipe_excluded_tables() TO authenticated;
GRANT ALL ON FUNCTION public.team_wipe_excluded_tables() TO service_role;

GRANT ALL ON FUNCTION public.team_wipe_in_progress(p_team integer) TO authenticated;
GRANT ALL ON FUNCTION public.team_wipe_in_progress(p_team integer) TO service_role;

GRANT ALL ON FUNCTION public.teams_timezone_from_location() TO authenticated;
GRANT ALL ON FUNCTION public.teams_timezone_from_location() TO service_role;

GRANT ALL ON FUNCTION public.timezone_for_location(p_country text, p_state text, p_city text) TO authenticated;
GRANT ALL ON FUNCTION public.timezone_for_location(p_country text, p_state text, p_city text) TO service_role;

REVOKE ALL ON FUNCTION public.tombstone_user_content() FROM PUBLIC;
GRANT ALL ON FUNCTION public.tombstone_user_content() TO service_role;

REVOKE ALL ON FUNCTION public.transfer_team_admin(p_team integer, p_from uuid, p_to uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.transfer_team_admin(p_team integer, p_from uuid, p_to uuid) TO service_role;

GRANT ALL ON FUNCTION public.tz_key(p text) TO authenticated;
GRANT ALL ON FUNCTION public.tz_key(p text) TO service_role;

REVOKE ALL ON FUNCTION public.unattached_uploads(p_min_age interval) FROM PUBLIC;
GRANT ALL ON FUNCTION public.unattached_uploads(p_min_age interval) TO service_role;

GRANT ALL ON FUNCTION public.unsend_is_final() TO authenticated;
GRANT ALL ON FUNCTION public.unsend_is_final() TO service_role;

REVOKE ALL ON FUNCTION public.wipe_team_data(p_team integer, p_actor uuid, p_trigger text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.wipe_team_data(p_team integer, p_actor uuid, p_trigger text) TO service_role;

GRANT ALL ON TABLE public.account_deletion_schedule TO service_role;
GRANT SELECT ON TABLE public.account_deletion_schedule TO authenticated;







GRANT ALL ON TABLE public.ai_overview_batches TO service_role;











GRANT ALL ON TABLE public.ai_overview_requests TO service_role;





GRANT SELECT,USAGE ON SEQUENCE public.ai_overview_requests_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.ai_overview_requests_id_seq TO service_role;

GRANT SELECT ON TABLE public.ai_summaries TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.ai_summaries TO authenticated;
GRANT ALL ON TABLE public.ai_summaries TO service_role;







GRANT SELECT ON TABLE public.ai_team_overviews TO anon;
GRANT SELECT ON TABLE public.ai_team_overviews TO authenticated;
GRANT ALL ON TABLE public.ai_team_overviews TO service_role;






GRANT SELECT ON TABLE public.announcement_dismissals TO anon;
GRANT SELECT,INSERT ON TABLE public.announcement_dismissals TO authenticated;
GRANT ALL ON TABLE public.announcement_dismissals TO service_role;




GRANT SELECT ON TABLE public.announcements TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.announcements TO authenticated;
GRANT ALL ON TABLE public.announcements TO service_role;




GRANT UPDATE(body) ON TABLE public.announcements TO authenticated;


GRANT SELECT ON TABLE public.api_cache TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.api_cache TO authenticated;
GRANT ALL ON TABLE public.api_cache TO service_role;



GRANT ALL ON TABLE public.attendance_pins TO service_role;

GRANT SELECT ON TABLE public.audit_log TO anon;
GRANT SELECT ON TABLE public.audit_log TO authenticated;
GRANT SELECT,INSERT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.audit_log TO service_role;







GRANT ALL ON SEQUENCE public.audit_log_id_seq TO service_role;
GRANT SELECT,USAGE ON SEQUENCE public.audit_log_id_seq TO authenticated;

GRANT ALL ON TABLE public.auditor_invite_attempts TO service_role;

GRANT SELECT ON TABLE public.blocks_mutes TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.blocks_mutes TO authenticated;
GRANT ALL ON TABLE public.blocks_mutes TO service_role;





GRANT ALL ON TABLE public.board_comment_votes TO service_role;





GRANT ALL ON TABLE public.board_comments TO service_role;











GRANT ALL ON TABLE public.board_posts TO service_role;










GRANT SELECT ON TABLE public.budget_categories TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.budget_categories TO authenticated;
GRANT ALL ON TABLE public.budget_categories TO service_role;



GRANT UPDATE(name) ON TABLE public.budget_categories TO authenticated;

GRANT UPDATE("position") ON TABLE public.budget_categories TO authenticated;



GRANT SELECT ON TABLE public.budget_expenses TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.budget_expenses TO authenticated;
GRANT ALL ON TABLE public.budget_expenses TO service_role;



GRANT UPDATE(category_id) ON TABLE public.budget_expenses TO authenticated;

GRANT UPDATE(amount) ON TABLE public.budget_expenses TO authenticated;

GRANT UPDATE(note) ON TABLE public.budget_expenses TO authenticated;



GRANT SELECT ON TABLE public.budget_funding TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.budget_funding TO authenticated;
GRANT ALL ON TABLE public.budget_funding TO service_role;



GRANT UPDATE(amount) ON TABLE public.budget_funding TO authenticated;

GRANT UPDATE(note) ON TABLE public.budget_funding TO authenticated;



GRANT UPDATE(category_id) ON TABLE public.budget_funding TO authenticated;

GRANT SELECT ON TABLE public.budget_funding_categories TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.budget_funding_categories TO authenticated;
GRANT ALL ON TABLE public.budget_funding_categories TO service_role;



GRANT UPDATE(name) ON TABLE public.budget_funding_categories TO authenticated;

GRANT UPDATE("position") ON TABLE public.budget_funding_categories TO authenticated;



GRANT SELECT ON TABLE public.build_log_comment_votes TO anon;
GRANT ALL ON TABLE public.build_log_comment_votes TO service_role;





GRANT SELECT ON TABLE public.build_log_comments TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.build_log_comments TO authenticated;
GRANT ALL ON TABLE public.build_log_comments TO service_role;











GRANT SELECT ON TABLE public.build_log_entries TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.build_log_entries TO authenticated;
GRANT ALL ON TABLE public.build_log_entries TO service_role;




GRANT UPDATE(title) ON TABLE public.build_log_entries TO authenticated;

GRANT UPDATE(body) ON TABLE public.build_log_entries TO authenticated;








GRANT SELECT ON TABLE public.build_log_likes TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.build_log_likes TO authenticated;
GRANT ALL ON TABLE public.build_log_likes TO service_role;





GRANT SELECT ON TABLE public.channel_members TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.channel_members TO authenticated;
GRANT ALL ON TABLE public.channel_members TO service_role;





GRANT UPDATE(permission) ON TABLE public.channel_members TO authenticated;

GRANT SELECT ON TABLE public.channels TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.channels TO authenticated;
GRANT ALL ON TABLE public.channels TO service_role;








GRANT ALL ON TABLE public.checkin_sends TO service_role;

GRANT ALL ON TABLE public.checkin_tokens TO service_role;

GRANT ALL ON TABLE public.client_errors TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.client_errors_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.client_errors_id_seq TO service_role;

GRANT ALL ON TABLE public.clock_in_attempts TO service_role;

GRANT ALL ON TABLE public.contract_notices TO service_role;





GRANT ALL ON TABLE public.day_plan_blocks TO service_role;
GRANT SELECT,INSERT,DELETE ON TABLE public.day_plan_blocks TO authenticated;

GRANT UPDATE(day) ON TABLE public.day_plan_blocks TO authenticated;

GRANT UPDATE(starts_at) ON TABLE public.day_plan_blocks TO authenticated;

GRANT UPDATE(ends_at) ON TABLE public.day_plan_blocks TO authenticated;

GRANT UPDATE(grp) ON TABLE public.day_plan_blocks TO authenticated;

GRANT UPDATE(title) ON TABLE public.day_plan_blocks TO authenticated;

GRANT UPDATE(location) ON TABLE public.day_plan_blocks TO authenticated;

GRANT UPDATE(note) ON TABLE public.day_plan_blocks TO authenticated;

GRANT UPDATE(updated_at) ON TABLE public.day_plan_blocks TO authenticated;

GRANT ALL ON TABLE public.day_plan_people TO service_role;
GRANT SELECT,INSERT,DELETE ON TABLE public.day_plan_people TO authenticated;

GRANT ALL ON TABLE public.event_replays TO service_role;
GRANT SELECT ON TABLE public.event_replays TO authenticated;

GRANT SELECT ON TABLE public.follows TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.follows TO authenticated;
GRANT ALL ON TABLE public.follows TO service_role;



GRANT SELECT ON TABLE public.hour_adjustments TO anon;
GRANT SELECT,INSERT ON TABLE public.hour_adjustments TO authenticated;
GRANT ALL ON TABLE public.hour_adjustments TO service_role;






GRANT UPDATE(status) ON TABLE public.hour_adjustments TO authenticated;


GRANT UPDATE(decided_by) ON TABLE public.hour_adjustments TO authenticated;

GRANT UPDATE(decided_at) ON TABLE public.hour_adjustments TO authenticated;



GRANT SELECT ON TABLE public.idea_cards TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.idea_cards TO authenticated;
GRANT ALL ON TABLE public.idea_cards TO service_role;



GRANT UPDATE(name) ON TABLE public.idea_cards TO authenticated;

GRANT UPDATE(notes) ON TABLE public.idea_cards TO authenticated;






GRANT SELECT ON TABLE public.idea_comments TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.idea_comments TO authenticated;
GRANT ALL ON TABLE public.idea_comments TO service_role;




GRANT UPDATE(body) ON TABLE public.idea_comments TO authenticated;

GRANT UPDATE(deleted) ON TABLE public.idea_comments TO authenticated;


GRANT SELECT ON TABLE public.idea_links TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.idea_links TO authenticated;
GRANT ALL ON TABLE public.idea_links TO service_role;





GRANT SELECT ON TABLE public.idea_members TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.idea_members TO authenticated;
GRANT ALL ON TABLE public.idea_members TO service_role;





GRANT SELECT ON TABLE public.idea_todos TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.idea_todos TO authenticated;
GRANT ALL ON TABLE public.idea_todos TO service_role;




GRANT UPDATE(title) ON TABLE public.idea_todos TO authenticated;

GRANT UPDATE(status) ON TABLE public.idea_todos TO authenticated;

GRANT UPDATE("position") ON TABLE public.idea_todos TO authenticated;



GRANT SELECT ON TABLE public.inventory_items TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.inventory_items TO authenticated;
GRANT ALL ON TABLE public.inventory_items TO service_role;



GRANT UPDATE(name) ON TABLE public.inventory_items TO authenticated;

GRANT UPDATE(quantity) ON TABLE public.inventory_items TO authenticated;

GRANT UPDATE(cost) ON TABLE public.inventory_items TO authenticated;

GRANT UPDATE(link) ON TABLE public.inventory_items TO authenticated;

GRANT UPDATE(notes) ON TABLE public.inventory_items TO authenticated;


GRANT UPDATE(updated_by) ON TABLE public.inventory_items TO authenticated;


GRANT UPDATE(updated_at) ON TABLE public.inventory_items TO authenticated;

GRANT SELECT ON TABLE public.invite_link_attempts TO anon;
GRANT SELECT,INSERT ON TABLE public.invite_link_attempts TO authenticated;
GRANT ALL ON TABLE public.invite_link_attempts TO service_role;

GRANT SELECT ON TABLE public.invite_links TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.invite_links TO authenticated;
GRANT ALL ON TABLE public.invite_links TO service_role;










GRANT SELECT ON TABLE public.invite_referrals TO anon;
GRANT SELECT,INSERT ON TABLE public.invite_referrals TO authenticated;
GRANT ALL ON TABLE public.invite_referrals TO service_role;





GRANT SELECT ON TABLE public.join_codes TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.join_codes TO authenticated;
GRANT ALL ON TABLE public.join_codes TO service_role;




GRANT UPDATE(active) ON TABLE public.join_codes TO authenticated;


GRANT ALL ON TABLE public.kiosk_sessions TO service_role;

GRANT SELECT(id) ON TABLE public.kiosk_sessions TO authenticated;

GRANT SELECT(team_number) ON TABLE public.kiosk_sessions TO authenticated;

GRANT SELECT(meeting_id) ON TABLE public.kiosk_sessions TO authenticated;

GRANT SELECT(started_by) ON TABLE public.kiosk_sessions TO authenticated;

GRANT SELECT(created_at) ON TABLE public.kiosk_sessions TO authenticated;

GRANT SELECT(ended_at) ON TABLE public.kiosk_sessions TO authenticated;

GRANT SELECT(ended_reason) ON TABLE public.kiosk_sessions TO authenticated;







GRANT SELECT(location_id) ON TABLE public.kiosk_sessions TO authenticated;

GRANT SELECT(mode) ON TABLE public.kiosk_sessions TO authenticated;

GRANT SELECT(expires_at) ON TABLE public.kiosk_sessions TO authenticated;

GRANT ALL ON TABLE public.match_form_templates TO service_role;
GRANT SELECT ON TABLE public.match_form_templates TO authenticated;





GRANT ALL ON TABLE public.match_form_versions TO service_role;
GRANT SELECT ON TABLE public.match_form_versions TO authenticated;














GRANT SELECT ON TABLE public.meeting_codes TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.meeting_codes TO authenticated;
GRANT ALL ON TABLE public.meeting_codes TO service_role;



GRANT UPDATE(active) ON TABLE public.meeting_codes TO authenticated;



GRANT SELECT ON TABLE public.meeting_notes TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.meeting_notes TO authenticated;
GRANT ALL ON TABLE public.meeting_notes TO service_role;

GRANT UPDATE(id) ON TABLE public.meeting_notes TO authenticated;

GRANT UPDATE(meeting_id) ON TABLE public.meeting_notes TO authenticated;

GRANT UPDATE(author_id) ON TABLE public.meeting_notes TO authenticated;

GRANT UPDATE(body) ON TABLE public.meeting_notes TO authenticated;


GRANT SELECT ON TABLE public.meeting_reminders_sent TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.meeting_reminders_sent TO authenticated;
GRANT ALL ON TABLE public.meeting_reminders_sent TO service_role;



GRANT SELECT ON TABLE public.meeting_rsvps TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.meeting_rsvps TO authenticated;
GRANT ALL ON TABLE public.meeting_rsvps TO service_role;

GRANT UPDATE(meeting_id) ON TABLE public.meeting_rsvps TO authenticated;

GRANT UPDATE(user_id) ON TABLE public.meeting_rsvps TO authenticated;

GRANT UPDATE(team_number) ON TABLE public.meeting_rsvps TO authenticated;

GRANT UPDATE(response) ON TABLE public.meeting_rsvps TO authenticated;

GRANT UPDATE(note) ON TABLE public.meeting_rsvps TO authenticated;


GRANT UPDATE(updated_at) ON TABLE public.meeting_rsvps TO authenticated;


GRANT ALL ON TABLE public.membership_history TO service_role;
GRANT SELECT ON TABLE public.membership_history TO authenticated;








GRANT ALL ON TABLE public.message_archive TO service_role;

GRANT SELECT ON TABLE public.message_reactions TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.message_reactions TO authenticated;
GRANT ALL ON TABLE public.message_reactions TO service_role;






GRANT SELECT ON TABLE public.messages TO anon;
GRANT SELECT,DELETE ON TABLE public.messages TO authenticated;
GRANT ALL ON TABLE public.messages TO service_role;




GRANT UPDATE(body) ON TABLE public.messages TO authenticated;

GRANT UPDATE(deleted) ON TABLE public.messages TO authenticated;





GRANT UPDATE(edited) ON TABLE public.messages TO authenticated;

GRANT SELECT ON TABLE public.moderation_results TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.moderation_results TO authenticated;
GRANT ALL ON TABLE public.moderation_results TO service_role;






GRANT SELECT ON TABLE public.notification_prefs TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.notification_prefs TO authenticated;
GRANT ALL ON TABLE public.notification_prefs TO service_role;

GRANT UPDATE(user_id) ON TABLE public.notification_prefs TO authenticated;

GRANT UPDATE(prefs) ON TABLE public.notification_prefs TO authenticated;

GRANT SELECT ON TABLE public.notifications TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.notifications TO authenticated;
GRANT ALL ON TABLE public.notifications TO service_role;




GRANT UPDATE(read_at) ON TABLE public.notifications TO authenticated;



GRANT ALL ON TABLE public.orphan_notices TO service_role;




GRANT SELECT ON TABLE public.our_robot TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.our_robot TO authenticated;
GRANT ALL ON TABLE public.our_robot TO service_role;


GRANT UPDATE(team_number) ON TABLE public.our_robot TO authenticated;

GRANT UPDATE(season) ON TABLE public.our_robot TO authenticated;

GRANT UPDATE(data) ON TABLE public.our_robot TO authenticated;

GRANT UPDATE(photos) ON TABLE public.our_robot TO authenticated;

GRANT UPDATE(updated_by) ON TABLE public.our_robot TO authenticated;

GRANT UPDATE(updated_at) ON TABLE public.our_robot TO authenticated;

GRANT SELECT ON TABLE public.parent_contacts TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.parent_contacts TO authenticated;
GRANT ALL ON TABLE public.parent_contacts TO service_role;

GRANT UPDATE(student_user_id) ON TABLE public.parent_contacts TO authenticated;

GRANT UPDATE(parent_email) ON TABLE public.parent_contacts TO authenticated;

GRANT UPDATE(child_name) ON TABLE public.parent_contacts TO authenticated;

GRANT UPDATE(notify_announcements) ON TABLE public.parent_contacts TO authenticated;

GRANT UPDATE(notify_meetings) ON TABLE public.parent_contacts TO authenticated;

GRANT UPDATE(notify_competition) ON TABLE public.parent_contacts TO authenticated;

GRANT UPDATE(updated_at) ON TABLE public.parent_contacts TO authenticated;

GRANT SELECT ON TABLE public.part_requests TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.part_requests TO authenticated;
GRANT ALL ON TABLE public.part_requests TO service_role;




GRANT UPDATE(title) ON TABLE public.part_requests TO authenticated;

GRANT UPDATE(item_name) ON TABLE public.part_requests TO authenticated;

GRANT UPDATE(quantity) ON TABLE public.part_requests TO authenticated;

GRANT UPDATE(estimated_cost) ON TABLE public.part_requests TO authenticated;

GRANT UPDATE(reason) ON TABLE public.part_requests TO authenticated;

GRANT UPDATE(link) ON TABLE public.part_requests TO authenticated;

GRANT UPDATE(note) ON TABLE public.part_requests TO authenticated;

GRANT UPDATE(status) ON TABLE public.part_requests TO authenticated;

GRANT UPDATE(resolved_by) ON TABLE public.part_requests TO authenticated;

GRANT UPDATE(resolved_note) ON TABLE public.part_requests TO authenticated;



GRANT UPDATE(updated_at) ON TABLE public.part_requests TO authenticated;

GRANT ALL ON TABLE public.pending_storage_deletions TO service_role;





GRANT SELECT ON TABLE public.picklists TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.picklists TO authenticated;
GRANT ALL ON TABLE public.picklists TO service_role;


GRANT UPDATE(team_number) ON TABLE public.picklists TO authenticated;

GRANT UPDATE(event_key) ON TABLE public.picklists TO authenticated;

GRANT UPDATE(entries) ON TABLE public.picklists TO authenticated;

GRANT UPDATE(updated_at) ON TABLE public.picklists TO authenticated;

GRANT SELECT ON TABLE public.pit_form_config TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.pit_form_config TO authenticated;
GRANT ALL ON TABLE public.pit_form_config TO service_role;


GRANT UPDATE(team_number) ON TABLE public.pit_form_config TO authenticated;

GRANT UPDATE(page_number) ON TABLE public.pit_form_config TO authenticated;

GRANT UPDATE(page_title) ON TABLE public.pit_form_config TO authenticated;

GRANT UPDATE(questions) ON TABLE public.pit_form_config TO authenticated;

GRANT UPDATE(updated_by) ON TABLE public.pit_form_config TO authenticated;

GRANT UPDATE(updated_at) ON TABLE public.pit_form_config TO authenticated;

GRANT SELECT ON TABLE public.pit_scouting TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.pit_scouting TO authenticated;
GRANT ALL ON TABLE public.pit_scouting TO service_role;


GRANT UPDATE(team_number) ON TABLE public.pit_scouting TO authenticated;

GRANT UPDATE(target_team_number) ON TABLE public.pit_scouting TO authenticated;

GRANT UPDATE(event_key) ON TABLE public.pit_scouting TO authenticated;

GRANT UPDATE(data) ON TABLE public.pit_scouting TO authenticated;

GRANT UPDATE(photos) ON TABLE public.pit_scouting TO authenticated;

GRANT UPDATE(created_by) ON TABLE public.pit_scouting TO authenticated;

GRANT UPDATE(updated_by) ON TABLE public.pit_scouting TO authenticated;


GRANT UPDATE(updated_at) ON TABLE public.pit_scouting TO authenticated;

GRANT SELECT ON TABLE public.poll_votes TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.poll_votes TO authenticated;
GRANT ALL ON TABLE public.poll_votes TO service_role;

GRANT UPDATE(poll_id) ON TABLE public.poll_votes TO authenticated;

GRANT UPDATE(user_id) ON TABLE public.poll_votes TO authenticated;

GRANT UPDATE(selected_options) ON TABLE public.poll_votes TO authenticated;


GRANT UPDATE(updated_at) ON TABLE public.poll_votes TO authenticated;


GRANT SELECT ON TABLE public.polls TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.polls TO authenticated;
GRANT ALL ON TABLE public.polls TO service_role;





GRANT UPDATE(closes_at) ON TABLE public.polls TO authenticated;

GRANT UPDATE(closed_by) ON TABLE public.polls TO authenticated;




GRANT SELECT ON TABLE public.profiles TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;


GRANT UPDATE(display_name) ON TABLE public.profiles TO authenticated;

GRANT UPDATE(avatar_url) ON TABLE public.profiles TO authenticated;

GRANT UPDATE(timezone_override) ON TABLE public.profiles TO authenticated;



GRANT UPDATE(first_name) ON TABLE public.profiles TO authenticated;

GRANT UPDATE(last_name) ON TABLE public.profiles TO authenticated;

GRANT UPDATE(username) ON TABLE public.profiles TO authenticated;



GRANT UPDATE(primary_sub_team_id) ON TABLE public.profiles TO authenticated;


GRANT SELECT ON TABLE public.project_links TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.project_links TO authenticated;
GRANT ALL ON TABLE public.project_links TO service_role;



GRANT UPDATE(url) ON TABLE public.project_links TO authenticated;

GRANT UPDATE(label) ON TABLE public.project_links TO authenticated;



GRANT SELECT ON TABLE public.project_tasks TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.project_tasks TO authenticated;
GRANT ALL ON TABLE public.project_tasks TO service_role;



GRANT UPDATE(title) ON TABLE public.project_tasks TO authenticated;

GRANT UPDATE(description) ON TABLE public.project_tasks TO authenticated;

GRANT UPDATE(assignee_id) ON TABLE public.project_tasks TO authenticated;

GRANT UPDATE(due_date) ON TABLE public.project_tasks TO authenticated;

GRANT UPDATE(status) ON TABLE public.project_tasks TO authenticated;

GRANT UPDATE(priority) ON TABLE public.project_tasks TO authenticated;

GRANT UPDATE("position") ON TABLE public.project_tasks TO authenticated;



GRANT UPDATE(updated_at) ON TABLE public.project_tasks TO authenticated;

GRANT SELECT ON TABLE public.projects TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.projects TO authenticated;
GRANT ALL ON TABLE public.projects TO service_role;



GRANT UPDATE(title) ON TABLE public.projects TO authenticated;

GRANT UPDATE(description) ON TABLE public.projects TO authenticated;

GRANT UPDATE(status) ON TABLE public.projects TO authenticated;

GRANT UPDATE(sub_team_id) ON TABLE public.projects TO authenticated;

GRANT UPDATE(start_date) ON TABLE public.projects TO authenticated;

GRANT UPDATE(end_date) ON TABLE public.projects TO authenticated;

GRANT UPDATE("position") ON TABLE public.projects TO authenticated;



GRANT UPDATE(updated_at) ON TABLE public.projects TO authenticated;

GRANT SELECT ON TABLE public.reports TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.reports TO authenticated;
GRANT ALL ON TABLE public.reports TO service_role;








GRANT ALL ON TABLE public.safety_contacts TO service_role;
GRANT SELECT,INSERT,DELETE ON TABLE public.safety_contacts TO authenticated;





GRANT ALL ON TABLE public.safety_flags TO service_role;
GRANT SELECT ON TABLE public.safety_flags TO authenticated;

GRANT UPDATE(status) ON TABLE public.safety_flags TO authenticated;

GRANT UPDATE(note) ON TABLE public.safety_flags TO authenticated;

GRANT ALL ON TABLE public.safety_outside_contacts TO service_role;
GRANT SELECT,INSERT,DELETE ON TABLE public.safety_outside_contacts TO authenticated;

GRANT ALL ON TABLE public.safety_reminder_log TO service_role;



GRANT SELECT ON TABLE public.saved_teams TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.saved_teams TO authenticated;
GRANT ALL ON TABLE public.saved_teams TO service_role;




GRANT ALL ON TABLE public.scheduled_calls TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.scheduled_calls_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.scheduled_calls_id_seq TO service_role;

GRANT SELECT ON TABLE public.scout_form_config TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.scout_form_config TO authenticated;
GRANT ALL ON TABLE public.scout_form_config TO service_role;


GRANT UPDATE(team_number) ON TABLE public.scout_form_config TO authenticated;

GRANT UPDATE(hidden_questions) ON TABLE public.scout_form_config TO authenticated;

GRANT UPDATE(custom_questions) ON TABLE public.scout_form_config TO authenticated;

GRANT UPDATE(updated_by) ON TABLE public.scout_form_config TO authenticated;

GRANT UPDATE(updated_at) ON TABLE public.scout_form_config TO authenticated;

GRANT ALL ON TABLE public.scout_signing_keys TO service_role;

GRANT SELECT ON TABLE public.scouting_assignments TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.scouting_assignments TO authenticated;
GRANT ALL ON TABLE public.scouting_assignments TO service_role;







GRANT UPDATE(status) ON TABLE public.scouting_assignments TO authenticated;

GRANT SELECT ON TABLE public.scouting_entries TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.scouting_entries TO authenticated;
GRANT ALL ON TABLE public.scouting_entries TO service_role;








GRANT UPDATE(data) ON TABLE public.scouting_entries TO authenticated;





GRANT SELECT ON TABLE public.season_archive TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.season_archive TO authenticated;
GRANT ALL ON TABLE public.season_archive TO service_role;





GRANT SELECT ON TABLE public.season_configs TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.season_configs TO authenticated;
GRANT ALL ON TABLE public.season_configs TO service_role;




GRANT ALL ON TABLE public.server_created_accounts TO service_role;

GRANT SELECT ON TABLE public.signins TO anon;
GRANT SELECT,DELETE ON TABLE public.signins TO authenticated;
GRANT ALL ON TABLE public.signins TO service_role;





GRANT UPDATE(clock_out_at) ON TABLE public.signins TO authenticated;








GRANT ALL ON TABLE public.signup_auditors TO service_role;

GRANT ALL ON TABLE public.signup_memberships TO service_role;






GRANT SELECT ON TABLE public.sub_team_links TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.sub_team_links TO authenticated;
GRANT ALL ON TABLE public.sub_team_links TO service_role;



GRANT UPDATE(url) ON TABLE public.sub_team_links TO authenticated;

GRANT UPDATE(label) ON TABLE public.sub_team_links TO authenticated;



GRANT SELECT ON TABLE public.sub_team_members TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.sub_team_members TO authenticated;
GRANT ALL ON TABLE public.sub_team_members TO service_role;




GRANT SELECT ON TABLE public.sub_teams TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.sub_teams TO authenticated;
GRANT ALL ON TABLE public.sub_teams TO service_role;



GRANT UPDATE(name) ON TABLE public.sub_teams TO authenticated;

GRANT UPDATE(color) ON TABLE public.sub_teams TO authenticated;




GRANT SELECT ON TABLE public.task_comments TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.task_comments TO authenticated;
GRANT ALL ON TABLE public.task_comments TO service_role;





GRANT ALL ON TABLE public.team_auditors TO service_role;
GRANT SELECT ON TABLE public.team_auditors TO authenticated;

GRANT SELECT ON TABLE public.team_claims TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.team_claims TO authenticated;
GRANT ALL ON TABLE public.team_claims TO service_role;









GRANT ALL ON TABLE public.team_exports TO service_role;









GRANT SELECT ON TABLE public.team_files TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.team_files TO authenticated;
GRANT ALL ON TABLE public.team_files TO service_role;









GRANT ALL ON TABLE public.team_kiosk_settings TO service_role;
GRANT SELECT ON TABLE public.team_kiosk_settings TO authenticated;

GRANT ALL ON TABLE public.team_locations TO service_role;
GRANT SELECT,INSERT ON TABLE public.team_locations TO authenticated;

GRANT UPDATE(name) ON TABLE public.team_locations TO authenticated;

GRANT UPDATE(sort) ON TABLE public.team_locations TO authenticated;

GRANT UPDATE(archived_at) ON TABLE public.team_locations TO authenticated;

GRANT SELECT ON TABLE public.team_members TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.team_members TO authenticated;
GRANT ALL ON TABLE public.team_members TO service_role;














GRANT ALL ON TABLE public.team_modules TO service_role;
GRANT SELECT ON TABLE public.team_modules TO authenticated;

GRANT ALL ON TABLE public.team_open_kiosk_settings TO service_role;
GRANT SELECT ON TABLE public.team_open_kiosk_settings TO authenticated;

GRANT ALL ON TABLE public.team_setup_state TO service_role;
GRANT SELECT ON TABLE public.team_setup_state TO authenticated;



GRANT SELECT ON TABLE public.team_strategic_notes TO anon;
GRANT SELECT,INSERT,DELETE ON TABLE public.team_strategic_notes TO authenticated;
GRANT ALL ON TABLE public.team_strategic_notes TO service_role;


GRANT UPDATE(team_number) ON TABLE public.team_strategic_notes TO authenticated;

GRANT UPDATE(target_team_number) ON TABLE public.team_strategic_notes TO authenticated;

GRANT UPDATE(season) ON TABLE public.team_strategic_notes TO authenticated;

GRANT UPDATE(strength) ON TABLE public.team_strategic_notes TO authenticated;

GRANT UPDATE(weakness) ON TABLE public.team_strategic_notes TO authenticated;

GRANT UPDATE(issues) ON TABLE public.team_strategic_notes TO authenticated;

GRANT UPDATE(compatibility) ON TABLE public.team_strategic_notes TO authenticated;

GRANT UPDATE(notes) ON TABLE public.team_strategic_notes TO authenticated;

GRANT UPDATE(custom_answers) ON TABLE public.team_strategic_notes TO authenticated;

GRANT UPDATE(updated_by) ON TABLE public.team_strategic_notes TO authenticated;

GRANT UPDATE(updated_at) ON TABLE public.team_strategic_notes TO authenticated;

GRANT ALL ON TABLE public.teams TO service_role;

GRANT SELECT(team_number) ON TABLE public.teams TO anon;
GRANT SELECT(team_number) ON TABLE public.teams TO authenticated;

GRANT SELECT(name) ON TABLE public.teams TO anon;
GRANT SELECT(name) ON TABLE public.teams TO authenticated;

GRANT SELECT(city) ON TABLE public.teams TO anon;
GRANT SELECT(city) ON TABLE public.teams TO authenticated;

GRANT SELECT(state_prov) ON TABLE public.teams TO anon;
GRANT SELECT(state_prov) ON TABLE public.teams TO authenticated;

GRANT SELECT(country) ON TABLE public.teams TO anon;
GRANT SELECT(country) ON TABLE public.teams TO authenticated;

GRANT SELECT(rookie_year) ON TABLE public.teams TO anon;
GRANT SELECT(rookie_year) ON TABLE public.teams TO authenticated;

GRANT SELECT(timezone) ON TABLE public.teams TO anon;
GRANT SELECT(timezone) ON TABLE public.teams TO authenticated;

GRANT SELECT(logo_url) ON TABLE public.teams TO anon;
GRANT SELECT(logo_url) ON TABLE public.teams TO authenticated;

GRANT SELECT(bio) ON TABLE public.teams TO anon;
GRANT SELECT(bio),UPDATE(bio) ON TABLE public.teams TO authenticated;

GRANT SELECT(links) ON TABLE public.teams TO anon;
GRANT SELECT(links),UPDATE(links) ON TABLE public.teams TO authenticated;

GRANT SELECT(status) ON TABLE public.teams TO anon;
GRANT SELECT(status) ON TABLE public.teams TO authenticated;

GRANT SELECT(orphaned_at) ON TABLE public.teams TO anon;
GRANT SELECT(orphaned_at) ON TABLE public.teams TO authenticated;

GRANT SELECT(tba_synced_at) ON TABLE public.teams TO anon;
GRANT SELECT(tba_synced_at) ON TABLE public.teams TO authenticated;

GRANT SELECT(created_at) ON TABLE public.teams TO anon;
GRANT SELECT(created_at) ON TABLE public.teams TO authenticated;

GRANT SELECT(socials) ON TABLE public.teams TO anon;
GRANT SELECT(socials),UPDATE(socials) ON TABLE public.teams TO authenticated;

GRANT SELECT(build_log_public) ON TABLE public.teams TO anon;
GRANT SELECT(build_log_public) ON TABLE public.teams TO authenticated;



GRANT SELECT(kiosk_require_pin) ON TABLE public.teams TO authenticated;

GRANT ALL ON TABLE public.votes TO service_role;




ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;




DROP TRIGGER IF EXISTS rotate_scout_key_on_signout ON auth.sessions;
CREATE TRIGGER rotate_scout_key_on_signout AFTER DELETE ON auth.sessions REFERENCING OLD TABLE AS old_sessions FOR EACH STATEMENT EXECUTE FUNCTION public.rotate_scout_key_on_signout();
DROP TRIGGER IF EXISTS aa_require_age_attestation ON auth.users;
CREATE TRIGGER aa_require_age_attestation BEFORE INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.require_age_attestation();
DROP TRIGGER IF EXISTS ab_auditor_signup ON auth.users;
CREATE TRIGGER ab_auditor_signup BEFORE INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.auditor_signup();
DROP TRIGGER IF EXISTS on_auth_user_confirmed_auditor ON auth.users;
CREATE TRIGGER on_auth_user_confirmed_auditor AFTER UPDATE OF email_confirmed_at ON auth.users FOR EACH ROW EXECUTE FUNCTION public.auditor_signup_apply();
DROP TRIGGER IF EXISTS on_auth_user_confirmed_claim ON auth.users;
CREATE TRIGGER on_auth_user_confirmed_claim AFTER UPDATE OF email_confirmed_at ON auth.users FOR EACH ROW EXECUTE FUNCTION public.claim_review_on_confirm();
DROP TRIGGER IF EXISTS on_auth_user_confirmed_membership ON auth.users;
CREATE TRIGGER on_auth_user_confirmed_membership AFTER UPDATE OF email_confirmed_at ON auth.users FOR EACH ROW EXECUTE FUNCTION public.membership_on_confirm();
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
DROP TRIGGER IF EXISTS on_auth_user_created_zz_auditor ON auth.users;
CREATE TRIGGER on_auth_user_created_zz_auditor AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.auditor_signup_apply();
DROP TRIGGER IF EXISTS on_owner_account_deleted ON auth.users;
CREATE TRIGGER on_owner_account_deleted BEFORE DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_owner_account_deletion();
DROP TRIGGER IF EXISTS rotate_scout_key_on_password ON auth.users;
CREATE TRIGGER rotate_scout_key_on_password AFTER UPDATE OF encrypted_password ON auth.users FOR EACH ROW EXECUTE FUNCTION public.rotate_scout_key_on_password();

DROP POLICY IF EXISTS "Users delete own avatar" ON storage.objects;
CREATE POLICY "Users delete own avatar" ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated
  USING (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
DROP POLICY IF EXISTS "Users update own avatar" ON storage.objects;
CREATE POLICY "Users update own avatar" ON storage.objects AS PERMISSIVE FOR UPDATE TO authenticated
  USING (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
DROP POLICY IF EXISTS "Users upload own avatar" ON storage.objects;
CREATE POLICY "Users upload own avatar" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
DROP POLICY IF EXISTS auditor_no_delete ON storage.objects;
CREATE POLICY auditor_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (((bucket_id = 'avatars'::text) OR (NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor))));
DROP POLICY IF EXISTS auditor_no_insert ON storage.objects;
CREATE POLICY auditor_no_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'avatars'::text) OR (NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor))));
DROP POLICY IF EXISTS auditor_no_update ON storage.objects;
CREATE POLICY auditor_no_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (((bucket_id = 'avatars'::text) OR (NOT ( SELECT public.caller_is_auditor() AS caller_is_auditor))));
DROP POLICY IF EXISTS avatars_teammate_read ON storage.objects;
CREATE POLICY avatars_teammate_read ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (((bucket_id = 'avatars'::text) AND (((storage.foldername(name))[1] = (auth.uid())::text) OR (EXISTS ( SELECT 1
   FROM (public.team_members tm_self
     JOIN public.team_members tm_owner ON ((tm_owner.team_number = tm_self.team_number)))
  WHERE ((tm_self.user_id = auth.uid()) AND ((tm_owner.user_id)::text = (storage.foldername(objects.name))[1]) AND (tm_self.role <> 'pending_mentor'::public.team_role) AND ((tm_owner.role <> 'pending_mentor'::public.team_role) OR (tm_self.role = 'team_admin'::public.team_role))))))));
DROP POLICY IF EXISTS post_media_own_delete ON storage.objects;
CREATE POLICY post_media_own_delete ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated
  USING (((bucket_id = 'post-media'::text) AND ((storage.foldername(name))[2] = (( SELECT auth.uid() AS uid))::text) AND public.is_team_member(
CASE
    WHEN ((storage.foldername(name))[1] ~ '^[0-9]{1,6}$'::text) THEN ((storage.foldername(name))[1])::integer
    ELSE NULL::integer
END)));
DROP POLICY IF EXISTS post_media_team_insert ON storage.objects;
CREATE POLICY post_media_team_insert ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'post-media'::text) AND ((storage.foldername(name))[2] = (( SELECT auth.uid() AS uid))::text) AND public.is_team_member(
CASE
    WHEN ((storage.foldername(name))[1] ~ '^[0-9]{1,6}$'::text) THEN ((storage.foldername(name))[1])::integer
    ELSE NULL::integer
END)));
DROP POLICY IF EXISTS post_media_team_read ON storage.objects;
CREATE POLICY post_media_team_read ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (((bucket_id = 'post-media'::text) AND (((storage.foldername(name))[1] = (( SELECT auth.uid() AS uid))::text) OR ((storage.foldername(name))[2] = (( SELECT auth.uid() AS uid))::text) OR (EXISTS ( SELECT 1
   FROM public.build_log_entries e
  WHERE ((e.media @> to_jsonb(objects.name)) AND public.is_team_member(e.team_number)))))));
DROP POLICY IF EXISTS team_files_member_read ON storage.objects;
CREATE POLICY team_files_member_read ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (((bucket_id = 'team-files'::text) AND (EXISTS ( SELECT 1
   FROM public.team_members
  WHERE (((team_members.team_number)::text = split_part(objects.name, '/'::text, 1)) AND (team_members.user_id = ( SELECT auth.uid() AS uid)) AND (team_members.role <> 'pending_mentor'::public.team_role)))) AND public.can_read_team_object(name)));
DROP POLICY IF EXISTS team_logos_admin_delete ON storage.objects;
CREATE POLICY team_logos_admin_delete ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated
  USING (((bucket_id = 'team-logos'::text) AND public.is_team_adult(((storage.foldername(name))[1])::integer)));
DROP POLICY IF EXISTS team_logos_admin_update ON storage.objects;
CREATE POLICY team_logos_admin_update ON storage.objects AS PERMISSIVE FOR UPDATE TO authenticated
  USING (((bucket_id = 'team-logos'::text) AND public.is_team_adult(((storage.foldername(name))[1])::integer)));
DROP POLICY IF EXISTS team_logos_admin_write ON storage.objects;
CREATE POLICY team_logos_admin_write ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'team-logos'::text) AND public.is_team_adult(((storage.foldername(name))[1])::integer)));
DROP POLICY IF EXISTS team_logos_public_read ON storage.objects;
CREATE POLICY team_logos_public_read ON storage.objects AS PERMISSIVE FOR SELECT TO public
  USING ((bucket_id = 'team-logos'::text));

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
END $$;

DROP POLICY IF EXISTS auton_private_topics_receive ON realtime.messages;
CREATE POLICY auton_private_topics_receive ON realtime.messages AS PERMISSIVE FOR SELECT TO authenticated
  USING (((extension = 'broadcast'::text) AND public.realtime_topic_allowed(realtime.topic())));

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog; END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-account-lifecycle', '30 15 * * *', 'select public.run_scheduled(''account-lifecycle'', null, 400000)'); END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-ai-collect', '20 16 * * *', 'select public.run_scheduled(''team-overview-batch'', ''collect'', 400000)'); END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-ai-submit', '25 16 * * *', 'select public.run_scheduled(''team-overview-batch'', ''submit_if_due'', 400000)'); END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-call-results', '*/15 * * * *', 'select public.record_scheduled_call_results()'); END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-claim-reviews', '9 * * * *', 'select public.run_scheduled(''account-lifecycle'', ''claim_new'')'); END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-close-meetings', '6 * * * *', 'select public.run_scheduled(''close-ended-meetings'')'); END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-contract-lifecycle', '5-55/10 15-17 * * *', 'select public.run_scheduled(''contract-lifecycle'', null, 400000)'); END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-meeting-reminders', '5 * * * *', 'select public.run_scheduled(''send-meeting-reminders'')'); END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-overdue-tasks', '7 * * * *', 'select public.run_scheduled(''check-overdue-tasks'')'); END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-purge-old-data', '15 0 1 * *', 'select public.run_scheduled(''purge-old-data'', null, 300000)'); END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-safety-alerts', '8 * * * *', 'select public.run_scheduled(''safety-alerts'', ''alerts'')'); END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-safety-daily', '32 15 * * *', 'select public.run_scheduled(''safety-alerts'', ''daily'')'); END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-stats-daily', '34 15 * * *', 'select public.run_scheduled(''stats-refresh'', ''daily'', 300000)'); END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-stats-events', '11 * * * *', 'select public.run_scheduled(''stats-refresh'', ''events'', 300000)'); END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN PERFORM cron.schedule('auton-weekly-checkin', '10 * * * *', 'select public.run_scheduled(''weekly-checkin'', null, 300000)'); END IF;
END $$;

