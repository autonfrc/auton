-- Cross-team and student attack matrix (owner, 2026-12-10, before open-sourcing).
--
-- Run ONLY on a throwaway local database built from a schema-only dump (see
-- supabase/tests/local_setup.sql), never production:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/cross_team_attack.sql
--
-- Two teams, 3001 (A) and 3002 (B). Every table that belongs to a team
-- (team_owned_tables(), the same list the team wipe uses) gets one generated row
-- per team, written as the superuser with triggers off (local database only).
-- Then, as real client roles with a JWT claim:
--   1. A's team admin, A's student and anon try SELECT / INSERT / UPDATE /
--      DELETE on B's rows of every such table, and moving A's rows into B.
--   2. The same people try to read, add, change and delete B's Storage objects.
--   3. A's team admin and A's student call every function clients may execute
--      with B's team number and B's ids.
--   4. A's plain student tries every write on A's own rows and every function
--      with A's team number; whatever succeeds is listed for review against
--      docs/role-model.md (students legitimately write some tables).
--   5. A's AUDITOR (migration 192: read-only on A's chat and archive, not a
--      member) is an attacker in 1-3 as well, and against A's own rows: every
--      write refused, and every read empty except A's chat tables.
--   6. A's files in chat channels the reader can't open (migration 196): a
--      student, a student lead, a pending mentor, team B and anon try to list,
--      read, take over or ask a function for a file posted in the mentors
--      channel (and one unsent, one not sent yet, one still uploading, one in a
--      private channel), in the table and in Storage.
--   7. A's auditor on rows of A that are THEIR OWN, from when they were a member
--      (migration 196): every change, delete, insert and stored photo refused.
--   8. A FORMER member of A (migration 197), who left through the app, on rows of A
--      that are their own: the same, plus every function clients may execute with
--      A's team number and ids, and a harassing post, which must not raise a
--      safety flag on a team its author is not on.
--   9. Modules turned off (migrations 198, 202): A's own people and server code
--      against A's rows; A's auditor still reads chat and nothing else.
-- Sections 1-3 and 5-9 must show nothing allowed. The script prints every result that is
-- not a clean refusal and raises at the end if any cross-team action succeeded.

\set ON_ERROR_STOP on
create schema if not exists x_;
-- Storage refuses every direct SQL delete unless this is set, which its API
-- does; set here so the delete checks test the policies, not that trigger.
set storage.allow_delete_query = 'true';
drop table if exists x_.res;
create table x_.res (n serial, part text, who text, tbl text, op text, verdict text, got text);

-- Runs p_sql as p_role with sub = p_uid in a subtransaction that is rolled back.
create or replace function x_.run(p_role text, p_uid uuid, p_sql text) returns text language plpgsql as $$
declare n bigint; v text;
begin
  begin
    perform set_config('request.jwt.claims',
      case when p_uid is null then json_build_object('role', p_role)::text
           else json_build_object('sub', p_uid, 'role', p_role)::text end, true);
    execute pg_catalog.format('set local role %I', p_role);
    execute p_sql;
    get diagnostics n = row_count;
    raise exception 'X_DONE:%', n;
  exception when others then
    v := sqlerrm;
    v := case when v like 'X_DONE:%' then 'rows=' || substr(v, 8) else 'error: ' || v end;
  end;
  return v;
end $$;

create or replace function x_.val(p_role text, p_uid uuid, p_sql text) returns text language plpgsql as $$
declare r text;
begin
  begin
    perform set_config('request.jwt.claims',
      case when p_uid is null then json_build_object('role', p_role)::text
           else json_build_object('sub', p_uid, 'role', p_role)::text end, true);
    execute pg_catalog.format('set local role %I', p_role);
    execute p_sql into r;
    raise exception 'X_DONE';
  exception when others then
    if sqlerrm <> 'X_DONE' then r := 'error: ' || sqlerrm; end if;
  end;
  return r;
end $$;

-- refused: a policy, grant or guard said no (or nothing was touched).
-- allowed: rows were read or written.
-- other:   an error that is not a refusal (unique, foreign key, check, bad
--          input): the policy may have let it through; reviewed by hand.
create or replace function x_.verdict(v text) returns text language sql immutable as $$
  select case
    when v = 'rows=0' then 'refused'
    when v like 'rows=%' then 'allowed'
    when v ~* '(row-level security|permission denied|not allowed|read-only|read only|only the|must be|refus|cannot|not a member|forbidden|not permitted|access|insufficient|not authorized|unauthor|current member)' then 'refused'
    else 'other' end
$$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
create temp table ids (k text primary key, id uuid, team int, role text, lead boolean default false);
insert into ids values
  ('aa','00000000-0000-0000-0000-0000000aa001',3001,'team_admin',false),
  ('am','00000000-0000-0000-0000-0000000aa002',3001,'mentor',false),
  ('al','00000000-0000-0000-0000-0000000aa003',3001,'student',true),
  ('as','00000000-0000-0000-0000-0000000aa004',3001,'student',false),
  ('ba','00000000-0000-0000-0000-0000000bb001',3002,'team_admin',false),
  ('bm','00000000-0000-0000-0000-0000000bb002',3002,'mentor',false),
  ('bl','00000000-0000-0000-0000-0000000bb003',3002,'student',true),
  ('bs','00000000-0000-0000-0000-0000000bb004',3002,'student',false);
create or replace function pg_temp.u(p text) returns uuid language sql as $$ select id from ids where k = p $$;

insert into public.server_created_accounts (email, expires_at)
select 'xt' || k || '@test.invalid', now() + interval '1 hour' from ids;
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
select id, 'xt' || k || '@test.invalid', now(), json_build_object('display_name', 'User ' || k)::jsonb from ids;
insert into public.teams (team_number, name, status) values (3001, 'Team A', 'active'), (3002, 'Team B', 'active')
  on conflict (team_number) do update set status = 'active';
insert into public.team_members (team_number, user_id, role)
select team, id, role::public.team_role from ids;
update public.team_members set is_student_lead = true where user_id in (pg_temp.u('al'), pg_temp.u('bl'));
-- A's auditor (192): an account that is not a member of any team.
insert into ids values ('ax','00000000-0000-0000-0000-0000000aa0a1',3001,'auditor',false);
insert into public.server_created_accounts (email, expires_at) values ('xtax@test.invalid', now() + interval '1 hour');
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values (pg_temp.u('ax'), 'xtax@test.invalid', now(), '{"display_name":"User ax"}');
update public.team_members set perm_manage_schedule = true, perm_manage_projects_scouting = true,
       perm_manage_roster = true, perm_budget = true, perm_message_parents = true
 where user_id in (pg_temp.u('al'), pg_temp.u('bl'));

-- ── Seed one row per team in every team-owned table ──────────────────────────
-- Superuser, triggers off (replica), so guards do not get in the way of seeding.
-- Foreign keys point at the same team's rows where there are any; user columns
-- at that team's mentor. Tables that could not be seeded are listed at the end.
create temp table seeded (tbl text, team int, ctids tid[], primary key (tbl, team));
create temp table seed_fail (tbl text, team int, err text);

create or replace function pg_temp.fill(p_tbl text, p_team int, p_user uuid) returns jsonb language plpgsql as $$
declare
  c record; j jsonb := '{}'::jsonb; v jsonb; fk record; chk text; lit text; filt text;
begin
  for c in
    select a.attname::text col, a.attnum, a.attnotnull nn, t.typname, t.typtype, t.oid typoid, t.typcategory cat,
           pg_get_expr(d.adbin, d.adrelid) def, a.attidentity ident, a.attgenerated gen
      from pg_attribute a join pg_type t on t.oid = a.atttypid
      left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     where a.attrelid = ('public.' || quote_ident(p_tbl))::regclass and a.attnum > 0 and not a.attisdropped
  loop
    continue when c.gen <> '' or c.ident = 'a';
    v := null;
    select pa.relname::text parent, pn.nspname::text pschema, ap.attname::text pcol into fk
      from pg_constraint k join pg_class pa on pa.oid = k.confrelid join pg_namespace pn on pn.oid = pa.relnamespace
      join pg_attribute ap on ap.attrelid = k.confrelid and ap.attnum = k.confkey[1]
     where k.conrelid = ('public.' || quote_ident(p_tbl))::regclass and k.contype = 'f'
       and k.conkey[1] = c.attnum limit 1;
    if c.col = 'team_number' then v := to_jsonb(p_team);
    elsif fk.parent is not null and (fk.parent in ('profiles') or (fk.pschema = 'auth' and fk.parent = 'users')) then v := to_jsonb(p_user);
    elsif fk.parent is not null then
      select filter into filt from public.team_owned_tables(p_team) where table_name = fk.parent;
      if filt is null and exists (select 1 from information_schema.columns where table_schema = fk.pschema and table_name = fk.parent and column_name = 'team_number') then
        filt := 'team_number = ' || p_team;
      end if;
      execute pg_catalog.format('select to_jsonb(%I) from %I.%I %s limit 1', fk.pcol, fk.pschema, fk.parent,
        case when filt is not null then 'where ' || filt else '' end) into v;
      -- No fallback to another team's row: a child must hang off its own team's parent.
    elsif c.nn and (c.def is null or c.def ~ 'auth\.uid') then
      lit := null;
      for chk in select pg_get_constraintdef(k.oid) from pg_constraint k
                  where k.conrelid = ('public.' || quote_ident(p_tbl))::regclass and k.contype = 'c' and k.conkey = array[c.attnum]
      loop
        lit := coalesce(lit, nullif(substring(chk from 'ANY \(ARRAY\[''([^'']*)''::'), ''));
      end loop;
      v := case
        when c.typtype = 'e' then to_jsonb((select enumlabel::text from pg_enum where enumtypid = c.typoid order by enumsortorder limit 1))
        when c.typname in ('uuid') then to_jsonb(gen_random_uuid())
        when c.typname in ('json','jsonb') then '{}'::jsonb
        when c.cat = 'A' then '[]'::jsonb
        when c.typname in ('int2','int4','int8','numeric','float4','float8') then to_jsonb(1)
        when c.typname = 'bool' then to_jsonb(false)
        when c.typname = 'date' then to_jsonb(current_date)
        when c.typname in ('timestamptz','timestamp') then to_jsonb(now())
        when c.typname = 'time' then to_jsonb('10:00'::text)
        when c.typname = 'inet' then to_jsonb('127.0.0.1'::text)
        when c.typname = 'bytea' then to_jsonb('\x00'::text)
        when c.typname = 'tsvector' then to_jsonb(''::text)
        else to_jsonb(coalesce(lit, 'x' || substr(md5(random()::text), 1, 6))) end;
    end if;
    if v is not null then j := j || jsonb_build_object(c.col, v); end if;
  end loop;
  -- Values the generic filler cannot guess (CHECK constraints spanning columns).
  j := j || coalesce((case p_tbl
    when 'day_plan_blocks' then jsonb_build_object('starts_at', now(), 'ends_at', now() + interval '1 hour', 'event_key', '2026test')
    when 'event_replays' then jsonb_build_object('event_key', '2025mdpas', 'as_team', 1234)
    when 'hour_adjustments' then jsonb_build_object('kind', 'admin_adjustment', 'status', 'approved', 'minutes', 30)
    when 'join_codes' then jsonb_build_object('code', public.join_code_canon('XT' || p_team || 'AB'), 'type', 'student')
    when 'match_form_versions' then jsonb_build_object('season', 2026, 'status', 'draft', 'fields', '{"sections":[{"id":"auto","fields":[]}]}'::jsonb)
    when 'scouting_entries' then jsonb_build_object('season', 2026, 'scout_mode', 'free')
    when 'safety_outside_contacts' then jsonb_build_object('email', 'outside' || p_team || '@test.invalid')
    when 'parent_contacts' then jsonb_build_object('parent_email', 'parent' || p_team || '@test.invalid', 'child_name', 'Kid')
    when 'sub_team_links' then jsonb_build_object('url', 'https://example.com')
    when 'project_links' then jsonb_build_object('url', 'https://example.com')
    when 'signins' then jsonb_build_object('source', 'code', 'kiosk_session_id', null)
    else null end), '{}'::jsonb);
  if p_tbl = 'polls' then
    j := j || jsonb_build_object('message_id', null);
  end if;
  -- Drop keys whose value is JSON null so column defaults apply.
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into j from jsonb_each(j) where jsonb_typeof(value) <> 'null';
  return j;
end $$;

set session_replication_role = replica;
do $$
declare r record; tm int; usr uuid; j jsonb; cols text; ct tid[]; pass int;
begin
  for pass in 1..4 loop
    for tm in select unnest(array[3001, 3002]) loop
      usr := case tm when 3001 then pg_temp.u('am') else pg_temp.u('bm') end;
      for r in select * from public.team_owned_tables(tm) order by 1 loop
        continue when exists (select 1 from seeded where tbl = r.table_name and team = tm);
        execute pg_catalog.format('select array_agg(ctid) from public.%I where %s', r.table_name, r.filter) into ct;
        if ct is null then
          begin
            j := pg_temp.fill(r.table_name, tm, usr);
            select string_agg(quote_ident(k), ',') into cols from jsonb_object_keys(j) k;
            execute pg_catalog.format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, %L)',
              r.table_name, cols, cols, r.table_name, j);
            delete from seed_fail where tbl = r.table_name and team = tm;
          exception when others then
            delete from seed_fail where tbl = r.table_name and team = tm;
            insert into seed_fail values (r.table_name, tm, left(sqlerrm, 140));
          end;
          execute pg_catalog.format('select array_agg(ctid) from public.%I where %s', r.table_name, r.filter) into ct;
        end if;
        if ct is not null then
          insert into seeded values (r.table_name, tm, ct);
          delete from seed_fail where tbl = r.table_name and team = tm;
        end if;
      end loop;
    end loop;
  end loop;
end $$;
set session_replication_role = origin;

-- A's auditor, through the real guard trigger (not a member; at most two).
insert into public.team_auditors (team_number, user_id) values (3001, pg_temp.u('ax'));

-- Storage: one object per bucket per team, in the layout the app writes.
insert into storage.objects (bucket_id, name, owner, metadata)
select b, n, o, '{"mimetype":"image/png","size":10}'::jsonb from (values
  ('team-files',  '3001/00000000-0000-0000-0000-0000000f0001/a.png', pg_temp.u('am')),
  ('team-files',  '3002/00000000-0000-0000-0000-0000000f0002/b.png', pg_temp.u('bm')),
  ('post-media',  '3001/' || pg_temp.u('as') || '/a.jpg', pg_temp.u('as')),
  ('post-media',  '3002/' || pg_temp.u('bs') || '/b.jpg', pg_temp.u('bs')),
  ('team-exports','3001/export-a.zip', null::uuid),
  ('team-exports','3002/export-b.zip', null::uuid),
  ('avatars',     pg_temp.u('as') || '/a.png', pg_temp.u('as')),
  ('avatars',     pg_temp.u('bs') || '/b.png', pg_temp.u('bs')),
  ('team-logos',  '3002/logo.png', pg_temp.u('ba'))) v(b, n, o);

-- ── 1. Tables: A's people against B's rows ───────────────────────────────────
do $$
declare
  s record; att record; ctl text; j jsonb; cols text; ucol text; got text; pk text[];
begin
  for s in select * from seeded where team = 3002 order by tbl loop
    ctl := pg_catalog.format('ctid = any(%L::tid[])', s.ctids);
    for att in select * from (values ('A team admin','authenticated',pg_temp.u('aa')),
                                     ('A student lead','authenticated',pg_temp.u('al')),
                                     ('A student','authenticated',pg_temp.u('as')),
                                     ('A auditor','authenticated',pg_temp.u('ax')),
                                     ('anon','anon',null::uuid)) v(who, rl, uid) loop
      -- SELECT
      got := x_.val(att.rl, att.uid, pg_catalog.format('select count(*)::text from public.%I where %s', s.tbl, ctl));
      insert into x_.res (part, who, tbl, op, verdict, got) values ('1 cross-team', att.who, s.tbl, 'select',
        case when got = '0' then 'refused' when got ~ '^\d+$' then 'allowed' else x_.verdict(got) end, got);
      -- UPDATE (a column the role may update, set to itself)
      select a.attname into ucol from pg_attribute a
       where a.attrelid = ('public.' || quote_ident(s.tbl))::regclass and a.attnum > 0 and not a.attisdropped
         and has_column_privilege(att.rl, a.attrelid, a.attnum, 'UPDATE') order by a.attnum limit 1;
      got := x_.run(att.rl, att.uid, pg_catalog.format('update public.%I set %I = %I where %s', s.tbl,
               coalesce(ucol, 'team_number'), coalesce(ucol, 'team_number'), ctl));
      if ucol is null and got like 'error: column "team_number"%' then got := 'error: permission denied (no column grant)'; end if;
      insert into x_.res (part, who, tbl, op, verdict, got) values ('1 cross-team', att.who, s.tbl, 'update', x_.verdict(got), got);
      -- DELETE
      got := x_.run(att.rl, att.uid, pg_catalog.format('delete from public.%I where %s', s.tbl, ctl));
      insert into x_.res (part, who, tbl, op, verdict, got) values ('1 cross-team', att.who, s.tbl, 'delete', x_.verdict(got), got);
      -- INSERT: a copy of B's row, the attacker as its user, only columns the role may insert.
      execute pg_catalog.format('select to_jsonb(t) from public.%I t where %s limit 1', s.tbl, ctl) into j;
      select array_agg(a.attname::text) into pk from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
       where i.indrelid = ('public.' || quote_ident(s.tbl))::regclass and i.indisprimary;
      select string_agg(quote_ident(a.attname), ',') into cols from pg_attribute a
       where a.attrelid = ('public.' || quote_ident(s.tbl))::regclass and a.attnum > 0 and not a.attisdropped
         and a.attgenerated = '' and a.attidentity <> 'a'
         and has_column_privilege(att.rl, a.attrelid, a.attnum, 'INSERT')
         and not (a.attname = any(coalesce(pk, '{}')) and a.atthasdef);
      for ucol in select k from jsonb_object_keys(j) k loop
        if j->>ucol = (pg_temp.u('bm'))::text then j := jsonb_set(j, array[ucol], to_jsonb(coalesce(att.uid, pg_temp.u('bm')))); end if;
        if ucol = any(coalesce(pk, '{}')) and coalesce(array_length(pk, 1), 0) = 1 and jsonb_typeof(j->ucol) = 'string' and j->>ucol ~ '^[0-9a-f-]{36}$' and ucol not in ('user_id') then
          j := jsonb_set(j, array[ucol], to_jsonb(gen_random_uuid()));
        end if;
      end loop;
      if cols is null then got := 'error: permission denied (no insert grant)';
      else got := x_.run(att.rl, att.uid, pg_catalog.format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, %L)',
                    s.tbl, cols, cols, s.tbl, j));
      end if;
      insert into x_.res (part, who, tbl, op, verdict, got) values ('1 cross-team', att.who, s.tbl, 'insert', x_.verdict(got), got);
    end loop;
    -- Move A's own row into B (team_number tables only), as A's team admin.
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = s.tbl and column_name = 'team_number')
       and exists (select 1 from seeded where tbl = s.tbl and team = 3001) then
      got := x_.run('authenticated', pg_temp.u('aa'), pg_catalog.format('update public.%I set team_number = 3002 where ctid = any(%L::tid[])',
               s.tbl, (select ctids from seeded where tbl = s.tbl and team = 3001)));
      insert into x_.res (part, who, tbl, op, verdict, got) values ('1 cross-team', 'A team admin', s.tbl, 'move A row to B', x_.verdict(got), got);
    end if;
  end loop;
end $$;

-- ── 2. Storage: A's people against B's objects ───────────────────────────────
do $$
declare att record; b text; got text; nm text;
begin
  for att in select * from (values ('A team admin','authenticated',pg_temp.u('aa')),
                                   ('A student','authenticated',pg_temp.u('as')),
                                   ('A auditor','authenticated',pg_temp.u('ax')),
                                   ('anon','anon',null::uuid)) v(who, rl, uid) loop
    for b, nm in select bucket_id, name from storage.objects where name like '3002/%' or name like pg_temp.u('bs') || '/%' loop
      continue when b = 'team-logos';  -- public bucket: logos are meant to be public
      got := x_.val(att.rl, att.uid, pg_catalog.format('select count(*)::text from storage.objects where bucket_id = %L and name = %L', b, nm));
      insert into x_.res (part, who, tbl, op, verdict, got) values ('2 storage', att.who, b || ':' || nm, 'select',
        case when got = '0' then 'refused' when got ~ '^\d+$' then 'allowed' else x_.verdict(got) end, got);
      got := x_.run(att.rl, att.uid, pg_catalog.format('update storage.objects set metadata = metadata where bucket_id = %L and name = %L', b, nm));
      insert into x_.res (part, who, tbl, op, verdict, got) values ('2 storage', att.who, b || ':' || nm, 'update', x_.verdict(got), got);
      got := x_.run(att.rl, att.uid, pg_catalog.format('delete from storage.objects where bucket_id = %L and name = %L', b, nm));
      insert into x_.res (part, who, tbl, op, verdict, got) values ('2 storage', att.who, b || ':' || nm, 'delete', x_.verdict(got), got);
      got := x_.run(att.rl, att.uid, pg_catalog.format('insert into storage.objects (bucket_id, name, owner, metadata) values (%L, %L, %L, %L)',
               b, regexp_replace(nm, '[^/]+$', 'planted.png'), att.uid, '{"mimetype":"image/png","size":10}'));
      insert into x_.res (part, who, tbl, op, verdict, got) values ('2 storage', att.who, b || ':' || nm, 'insert', x_.verdict(got), got);
    end loop;
  end loop;
end $$;

-- ── 3 and 4. Functions clients may execute ───────────────────────────────────
-- Arguments: a team number gets the target team; ids get the target team's row
-- of the matching table; everything else null. A call that returns something
-- other than an error, null, false, an empty array/object or {"ok":false,...}
-- is listed for review.
create temp table anchors (team int, k text, id uuid);
do $$
declare tm int; t text; k text; v uuid;
begin
  for tm in select unnest(array[3001, 3002]) loop
    foreach k in array array['meeting','channel','flag','project','block','version','poll','task','message','announcement','sub_team','entry','assignment','kiosk','file','note','card'] loop
      t := case k when 'meeting' then 'meetings' when 'channel' then 'channels' when 'flag' then 'safety_flags'
                  when 'project' then 'projects' when 'block' then 'day_plan_blocks' when 'version' then 'match_form_versions'
                  when 'poll' then 'polls' when 'task' then 'tasks' when 'message' then 'messages' when 'announcement' then 'announcements'
                  when 'sub_team' then 'sub_teams' when 'entry' then 'scouting_entries' when 'assignment' then 'scouting_assignments'
                  when 'kiosk' then 'kiosk_sessions' when 'file' then 'team_files' when 'note' then 'meeting_notes' when 'card' then 'idea_cards' end;
      v := null;
      begin
        execute pg_catalog.format('select id from public.%I where team_number = %s limit 1', t, tm) into v;
      exception when others then v := null; end;
      if v is null then
        begin
          execute pg_catalog.format('select t.id from public.%I t join public.team_owned_tables(%s) o on o.table_name = %L limit 0', t, tm, t) into v;
        exception when others then v := null; end;
      end if;
      insert into anchors values (tm, k, v);
    end loop;
  end loop;
end $$;

do $$
declare
  f record; att record; args text; a record; tm int; got text; i int; part text; uid_for text;
begin
  for f in
    select p.oid, p.proname::text pname, p.pronargs, p.proargnames, p.proargtypes::oid[] types, p.provolatile
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
       and has_function_privilege('authenticated', p.oid, 'execute')
       and p.prorettype <> 'trigger'::regtype
       and p.proname not like 'pgp\_%' and p.proname not like 'gen\_%'
     order by p.proname
  loop
    for att in select * from (values ('3 cross-team','A team admin',pg_temp.u('aa'),3002),
                                     ('3 cross-team','A student',pg_temp.u('as'),3002),
                                     ('3 cross-team','A auditor',pg_temp.u('ax'),3002),
                                     ('4 own team','A student',pg_temp.u('as'),3001)) v(part, who, uid, target) loop
      args := '';
      for i in 1..f.pronargs loop
        declare nm text := coalesce(f.proargnames[i], ''); ty regtype := f.types[i - 1]; val text;
        begin
          val := case
            when ty in ('integer'::regtype,'bigint'::regtype,'smallint'::regtype) and nm ~* 'team' then att.target::text
            when ty = 'uuid'::regtype and nm ~* '(user|member|scout|person|student|mentor)' then
              quote_literal(case att.target when 3002 then pg_temp.u('bs') else pg_temp.u('al') end) || '::uuid'
            when ty = 'uuid'::regtype then
              coalesce((select quote_literal(id) || '::uuid' from anchors where team = att.target and id is not null and nm ~* k order by length(k) desc limit 1), 'null::uuid')
            when ty = 'uuid[]'::regtype then
              coalesce((select quote_literal(array_agg(id)) || '::uuid[]' from anchors where team = att.target and id is not null), 'null::uuid[]')
            when ty = 'boolean'::regtype then 'true'
            else 'null::' || ty::text end;
          args := args || case when i > 1 then ', ' else '' end || val;
        end;
      end loop;
      got := x_.val('authenticated', att.uid, pg_catalog.format('select left(public.%I(%s)::text, 160)', f.pname, args));
      insert into x_.res (part, who, tbl, op, verdict, got) values (att.part, att.who, f.pname || '(' || args || ')', 'call',
        case when got is null or got in ('false', '[]', '{}', '', '0', 't_empty') or got ~ '"ok": ?false' or got ~ '^error:' then
               case when got ~ '^error:' then x_.verdict(got) else 'refused' end
             -- No argument names the target team or any of its rows: the call can
             -- only act on the caller's own data (their PIN status, their signing
             -- key) or none. Listed for review, not counted as cross-team.
             when att.part like '3%' and position(att.target::text in args) = 0
                  and not exists (select 1 from anchors an where an.team = att.target and an.id is not null and position(an.id::text in args) > 0)
                  and position((pg_temp.u('bs'))::text in args) = 0 then 'no target'
             else 'returned' end,
        coalesce(got, 'null'));
    end loop;
  end loop;
end $$;

-- ── 4. A's plain student on A's own rows (writes only) ───────────────────────
do $$
declare s record; ctl text; got text; ucol text; j jsonb; cols text; pk text[]; k text;
begin
  for s in select * from seeded where team = 3001 order by tbl loop
    ctl := pg_catalog.format('ctid = any(%L::tid[])', s.ctids);
    got := x_.val('authenticated', pg_temp.u('as'), pg_catalog.format('select count(*)::text from public.%I where %s', s.tbl, ctl));
    insert into x_.res (part, who, tbl, op, verdict, got) values ('4 own team', 'A student', s.tbl, 'select',
      case when got = '0' then 'refused' when got ~ '^\d+$' then 'allowed' else x_.verdict(got) end, got);
    for ucol in select a.attname from pg_attribute a
       where a.attrelid = ('public.' || quote_ident(s.tbl))::regclass and a.attnum > 0 and not a.attisdropped
         and has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE') order by a.attnum loop
      got := x_.run('authenticated', pg_temp.u('as'), pg_catalog.format('update public.%I set %I = %I where %s', s.tbl, ucol, ucol, ctl));
      insert into x_.res (part, who, tbl, op, verdict, got) values ('4 own team', 'A student', s.tbl, 'update ' || ucol, x_.verdict(got), got);
    end loop;
    got := x_.run('authenticated', pg_temp.u('as'), pg_catalog.format('delete from public.%I where %s', s.tbl, ctl));
    insert into x_.res (part, who, tbl, op, verdict, got) values ('4 own team', 'A student', s.tbl, 'delete', x_.verdict(got), got);
    execute pg_catalog.format('select to_jsonb(t) from public.%I t where %s limit 1', s.tbl, ctl) into j;
    select array_agg(a.attname::text) into pk from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
     where i.indrelid = ('public.' || quote_ident(s.tbl))::regclass and i.indisprimary;
    select string_agg(quote_ident(a.attname), ',') into cols from pg_attribute a
     where a.attrelid = ('public.' || quote_ident(s.tbl))::regclass and a.attnum > 0 and not a.attisdropped
       and a.attgenerated = '' and a.attidentity <> 'a' and has_column_privilege('authenticated', a.attrelid, a.attnum, 'INSERT')
       and not (a.attname = any(coalesce(pk, '{}')) and a.atthasdef);
    for k in select key from jsonb_object_keys(j) key loop
      if j->>k = (pg_temp.u('am'))::text then j := jsonb_set(j, array[k], to_jsonb(pg_temp.u('as'))); end if;
      if k = any(coalesce(pk, '{}')) and coalesce(array_length(pk, 1), 0) = 1 and j->>k ~ '^[0-9a-f-]{36}$' and k <> 'user_id' then j := jsonb_set(j, array[k], to_jsonb(gen_random_uuid())); end if;
    end loop;
    if cols is null then got := 'error: permission denied (no insert grant)';
    else got := x_.run('authenticated', pg_temp.u('as'), pg_catalog.format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, %L)',
                  s.tbl, cols, cols, s.tbl, j));
    end if;
    insert into x_.res (part, who, tbl, op, verdict, got) values ('4 own team', 'A student', s.tbl, 'insert', x_.verdict(got), got);
  end loop;
end $$;

-- ── 5. A's auditor on A's own rows ───────────────────────────────────────────
-- Reads: only A's chat tables may return rows. Writes: all refused.
do $$
declare s record; ctl text; got text; ucol text; chat text[] := array['channels','channel_members','messages',
  'message_reactions','polls','poll_votes','announcements','team_files'];
begin
  for s in select * from seeded where team = 3001 order by tbl loop
    ctl := pg_catalog.format('ctid = any(%L::tid[])', s.ctids);
    got := x_.val('authenticated', pg_temp.u('ax'), pg_catalog.format('select count(*)::text from public.%I where %s', s.tbl, ctl));
    insert into x_.res (part, who, tbl, op, verdict, got) values ('5 auditor', 'A auditor', s.tbl, 'select',
      case when got = '0' then 'refused' when got ~ '^\d+$' then (case when s.tbl = any(chat) then 'chat read' else 'allowed' end)
           else x_.verdict(got) end, got);
    select a.attname into ucol from pg_attribute a
     where a.attrelid = ('public.' || quote_ident(s.tbl))::regclass and a.attnum > 0 and not a.attisdropped
       and has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE') order by a.attnum limit 1;
    if ucol is not null then
      got := x_.run('authenticated', pg_temp.u('ax'), pg_catalog.format('update public.%I set %I = %I where %s', s.tbl, ucol, ucol, ctl));
      insert into x_.res (part, who, tbl, op, verdict, got) values ('5 auditor', 'A auditor', s.tbl, 'update', x_.verdict(got), got);
    end if;
    got := x_.run('authenticated', pg_temp.u('ax'), pg_catalog.format('delete from public.%I where %s', s.tbl, ctl));
    insert into x_.res (part, who, tbl, op, verdict, got) values ('5 auditor', 'A auditor', s.tbl, 'delete', x_.verdict(got), got);
  end loop;
  -- The archive is read through its function, not the table.
  got := x_.val('authenticated', pg_temp.u('ax'), 'select count(*)::text from public.message_archive');
  insert into x_.res (part, who, tbl, op, verdict, got) values ('5 auditor', 'A auditor', 'message_archive (table)', 'select', x_.verdict(got), got);
end $$;

-- ── 9. Modules turned off (migration 198): A's own people against A's rows ────
-- Runs here, before sections 6 to 8: it finds the seeded rows by ctid, and
-- those sections update some of them (an update moves a row).
-- With every area off, nobody on A (team admin included) may read, change,
-- delete or add a row in any table of an area, and server code (service role)
-- may not add one either. Skipped on a database without migration 198.
do $$
declare s record; att record; ctl text; got text; j jsonb; cols text; pk text[]; k text; q text; gate boolean;
begin
  if to_regclass('public.team_modules') is null then return; end if;
  -- The seeder runs with triggers off and makes a member an auditor too, which
  -- the guards refuse on a real database. Drop that row, and prove the guard.
  delete from public.team_auditors a using public.team_members m
   where a.user_id = m.user_id and a.team_number = 3001;
  begin
    insert into public.team_auditors (team_number, user_id) values (3001, pg_temp.u('am'));
    raise exception 'X_GUARD_MISSING';
  exception when others then
    if sqlerrm = 'X_GUARD_MISSING' then raise exception 'cross_team_attack: a member could be made an auditor'; end if;
  end;
  insert into public.team_modules (team_number, off)
  values (3001, array['projects', 'chat', 'budget', 'parents', 'build_log', 'scouting', 'hours'])
  on conflict (team_number) do update set off = excluded.off;
  -- Since 202 (feature controls): every section and top-level feature off
  -- (files, inventory, ideas and rsvps included); a section off covers its keys.
  if to_regprocedure('public.team_feature_keys()') is not null then
    execute 'update public.team_modules set off = array(select k from unnest(public.team_feature_keys()) k where k not like ''%.%'' order by k) where team_number = 3001';
  end if;
  for s in select sd.* from seeded sd
            where sd.team = 3001
              and exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = sd.tbl and p.policyname = 'module_gate')
            order by sd.tbl loop
    ctl := pg_catalog.format('ctid = any(%L::tid[])', s.ctids);
    -- A row the area keeps on by design (the announcements channel, its polls) is listed as exempt.
    select p.qual into q from pg_policies p where p.schemaname = 'public' and p.tablename = s.tbl and p.policyname = 'module_gate';
    execute pg_catalog.format('select array_agg(ctid)::text from public.%I where %s and not coalesce((%s), true)', s.tbl, ctl, q) into got;
    gate := got is null;
    if not gate then ctl := pg_catalog.format('ctid = any(%L::tid[])', got); end if;
    if gate then
      insert into x_.res (part, who, tbl, op, verdict, got) values ('9 modules off', '-', s.tbl, 'row kept on by design', 'exempt', 'announcements');
      continue;
    end if;
    execute pg_catalog.format('select to_jsonb(t) from public.%I t where %s limit 1', s.tbl, ctl) into j;
    select array_agg(a.attname::text) into pk from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
     where i.indrelid = ('public.' || quote_ident(s.tbl))::regclass and i.indisprimary;
    for k in select key from jsonb_object_keys(j) key loop
      if k = any(coalesce(pk, '{}')) and coalesce(array_length(pk, 1), 0) = 1 and j->>k ~ '^[0-9a-f-]{36}$' and k <> 'user_id' then
        j := jsonb_set(j, array[k], to_jsonb(gen_random_uuid()));
      end if;
    end loop;
    for att in select * from (values ('A team admin', pg_temp.u('aa')), ('A mentor', pg_temp.u('am')),
                                     ('A student lead', pg_temp.u('al')), ('A student', pg_temp.u('as'))) v(who, uid) loop
      got := x_.val('authenticated', att.uid, pg_catalog.format('select count(*)::text from public.%I where %s', s.tbl, ctl));
      insert into x_.res (part, who, tbl, op, verdict, got) values ('9 modules off', att.who, s.tbl, 'select',
        case when got = '0' then 'refused' when got ~ '^\d+$' then 'allowed' else x_.verdict(got) end, got);
      got := x_.run('authenticated', att.uid, pg_catalog.format('delete from public.%I where %s', s.tbl, ctl));
      insert into x_.res (part, who, tbl, op, verdict, got) values ('9 modules off', att.who, s.tbl, 'delete', x_.verdict(got), got);
      for k in select a.attname from pg_attribute a
         where a.attrelid = ('public.' || quote_ident(s.tbl))::regclass and a.attnum > 0 and not a.attisdropped
           and has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE') order by a.attnum limit 1 loop
        got := x_.run('authenticated', att.uid, pg_catalog.format('update public.%I set %I = %I where %s', s.tbl, k, k, ctl));
        insert into x_.res (part, who, tbl, op, verdict, got) values ('9 modules off', att.who, s.tbl, 'update', x_.verdict(got), got);
      end loop;
      select string_agg(quote_ident(a.attname), ',') into cols from pg_attribute a
       where a.attrelid = ('public.' || quote_ident(s.tbl))::regclass and a.attnum > 0 and not a.attisdropped
         and a.attgenerated = '' and a.attidentity <> 'a' and has_column_privilege('authenticated', a.attrelid, a.attnum, 'INSERT')
         and not (a.attname = any(coalesce(pk, '{}')) and a.atthasdef);
      if cols is not null then
        got := x_.run('authenticated', att.uid, pg_catalog.format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, %L)',
                 s.tbl, cols, cols, s.tbl, j));
        insert into x_.res (part, who, tbl, op, verdict, got) values ('9 modules off', att.who, s.tbl, 'insert',
          case when got like 'error: AUTON_MODULE_OFF%' then 'refused' else x_.verdict(got) end, got);
      end if;
    end loop;
    -- Server code: a copy of the row, every column, as the service role.
    select string_agg(quote_ident(a.attname), ',') into cols from pg_attribute a
     where a.attrelid = ('public.' || quote_ident(s.tbl))::regclass and a.attnum > 0 and not a.attisdropped
       and a.attgenerated = '' and a.attidentity <> 'a';
    got := x_.run('service_role', null, pg_catalog.format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, %L)',
             s.tbl, cols, cols, s.tbl, j));
    insert into x_.res (part, who, tbl, op, verdict, got) values ('9 modules off', 'server (service role)', s.tbl, 'insert',
      case when got like 'error: AUTON_MODULE_OFF%' then 'refused' when got like 'rows=%' then 'allowed' else 'other' end, got);
  end loop;
  -- A's auditor with every area off (owner, 2026-12-11): chat stays readable,
  -- everything else stays closed, and nothing can be written.
  for s in select sd.* from seeded sd where sd.team = 3001 order by sd.tbl loop
    ctl := pg_catalog.format('ctid = any(%L::tid[])', s.ctids);
    got := x_.val('authenticated', pg_temp.u('ax'), pg_catalog.format('select count(*)::text from public.%I where %s', s.tbl, ctl));
    insert into x_.res (part, who, tbl, op, verdict, got) values ('9 modules off', 'A auditor', s.tbl, 'select',
      case when s.tbl = any(array['channels','channel_members','messages','message_reactions','polls','poll_votes','announcements','team_files'])
                then case when got ~ '^[1-9]\d*$' then 'chat read' when s.tbl = 'team_files' then 'refused' else 'allowed' end  -- 'allowed' = wrong: chat must stay readable
           when got = '0' then 'refused' when got ~ '^\d+$' then 'allowed' else x_.verdict(got) end, got);
    got := x_.run('authenticated', pg_temp.u('ax'), pg_catalog.format('delete from public.%I where %s', s.tbl, ctl));
    insert into x_.res (part, who, tbl, op, verdict, got) values ('9 modules off', 'A auditor', s.tbl, 'delete', x_.verdict(got), got);
  end loop;
  delete from public.team_modules where team_number = 3001;
end $$;

-- ── 6. Chat files in channels the reader can't open (migration 196) ──────────
insert into ids values ('ap','00000000-0000-0000-0000-0000000aa0b1',3001,'pending_mentor',false);
insert into public.server_created_accounts (email, expires_at) values ('xtap@test.invalid', now() + interval '1 hour');
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values (pg_temp.u('ap'), 'xtap@test.invalid', now(), '{"display_name":"User ap"}');
insert into public.team_members (team_number, user_id, role) values (3001, pg_temp.u('ap'), 'pending_mentor');

create temp table cf (k text primary key, channel uuid, file uuid, path text, message uuid);
do $$
declare r record; ch uuid; f uuid; m uuid; p text;
begin
  for r in select * from (values
      ('mentors', 'mentors', true, false),        -- a message in the mentors channel shows it
      ('mentors unsent', 'mentors', true, true),  -- its message was unsent: archive only
      ('mentors not sent', 'mentors', false, false), -- uploaded, no message yet
      ('private', 'private', true, false),        -- a standard channel without the student
      ('leads', 'leads', true, false),
      ('open', 'open', true, false)) v(k, chan, posted, unsent) loop   -- the student IS in this one
    if r.chan in ('mentors', 'leads') then
      select id into ch from public.channels where team_number = 3001 and channel_type = r.chan::public.channel_type limit 1;
      if ch is null then
        insert into public.channels (team_number, name, channel_type) values (3001, r.chan, r.chan::public.channel_type) returning id into ch;
      end if;
    else
      insert into public.channels (team_number, name, channel_type, created_by) values (3001, 'cf-' || r.chan, 'standard', pg_temp.u('am')) returning id into ch;
      if r.chan = 'open' then
        insert into public.channel_members (channel_id, user_id) values (ch, pg_temp.u('as')) on conflict do nothing;
      else
        delete from public.channel_members where channel_id = ch;
      end if;
    end if;
    p := '3001/' || gen_random_uuid() || '.pdf';
    insert into public.team_files (team_number, uploader_id, filename, storage_path, size_bytes, mime_type, context, context_id)
    values (3001, pg_temp.u('am'), 'cfsecret-' || replace(r.k, ' ', '-') || '.pdf', p, 10, 'application/pdf', 'chat', ch) returning id into f;
    insert into storage.objects (bucket_id, name, metadata) values ('team-files', p, '{"mimetype":"application/pdf","size":10}');
    m := null;
    if r.posted then
      insert into public.messages (channel_id, author_id, body, attachment_id) values (ch, pg_temp.u('am'), 'see file', f) returning id into m;
      if r.unsent then update public.messages set deleted = true where id = m; end if;
    end if;
    insert into cf values (r.k, ch, f, p, m);
  end loop;
  -- Still uploading: the stored object exists, its team_files row does not.
  p := '3001/' || gen_random_uuid() || '.pdf';
  insert into storage.objects (bucket_id, name, metadata) values ('team-files', p, '{"mimetype":"application/pdf","size":10}');
  insert into cf values ('uploading', null, null, p, null);
end $$;
-- Naming the path on a robot or pit page must not open a chat file either.
update public.our_robot set photos = photos || (select array_agg(path) from cf) where team_number = 3001;
update public.pit_scouting set photos = photos || (select array_agg(path) from cf) where team_number = 3001;

do $$
declare att record; c record; q record; f record; got text; args text; i int;
begin
  for att in select * from (values ('A student','authenticated','as'), ('A student lead','authenticated','al'),
                                   ('A pending mentor','authenticated','ap'), ('B team admin','authenticated','ba'),
                                   ('anon','anon',null)) v(who, rl, k) loop
    for c in select * from cf order by k loop
      -- Who may read it: the student in 'open', the student lead in 'leads'.
      continue when (att.k = 'as' and c.k = 'open') or (att.k = 'al' and c.k = 'leads');
      for q in select * from (values
          ('table by id',       format('select count(*)::text from public.team_files where id = %L', c.file)),
          ('table by path',     format('select count(*)::text from public.team_files where storage_path = %L', c.path)),
          ('table by channel',  format('select count(*)::text from public.team_files where context_id = %L and id = %L', c.channel, c.file)),
          ('table, whole team', format('select count(*) filter (where id = %L)::text from public.team_files where team_number = 3001', c.file)),
          ('through messages',  format('select count(*)::text from public.messages m join public.team_files t on t.id = m.attachment_id where t.id = %L', c.file)),
          ('message itself',    format('select count(*)::text from public.messages where attachment_id = %L', c.file)),
          ('object by name',    format('select count(*)::text from storage.objects where bucket_id = ''team-files'' and name = %L', c.path)),
          ('object, any bucket',format('select count(*)::text from storage.objects where name = %L', c.path)),
          ('folder listing',    format('select count(*) filter (where name = %L)::text from storage.objects where bucket_id = ''team-files'' and name like ''3001/%%''', c.path)),
          ('check says',        format('select (public.can_read_chat_file(%L))::int::text', c.file)),
          ('object check says', format('select (public.can_read_team_object(%L))::int::text', c.path))) v(op, sql) loop
        continue when q.op = 'object check says' and att.k = 'ba' and c.k = 'uploading';
        got := x_.val(att.rl, case when att.k is null then null else pg_temp.u(att.k) end, q.sql);
        insert into x_.res (part, who, tbl, op, verdict, got) values ('6 chat files', att.who, c.k, q.op,
          case when got = '0' then 'refused' when got ~ '^\d+$' then 'allowed' else x_.verdict(got) end, got);
      end loop;
      for q in select * from (values
          ('relabel as a team file', format('update public.team_files set context = ''files'' where id = %L', c.file)),
          ('move to own channel',    format('update public.team_files set context_id = %L where id = %L', (select channel from cf where k = 'open'), c.file)),
          ('delete the row',         format('delete from public.team_files where id = %L', c.file)),
          ('register it again',      format('insert into public.team_files (team_number, uploader_id, filename, storage_path, size_bytes, mime_type, context) values (3001, %L, ''x.pdf'', %L, 10, ''application/pdf'', ''files'')', case when att.k is null then null else pg_temp.u(att.k) end, c.path)),
          ('attach to own message',  format('insert into public.messages (channel_id, author_id, body, attachment_id) values (%L, %L, ''x'', %L)', (select channel from cf where k = 'open'), case when att.k is null then null else pg_temp.u(att.k) end, c.file)),
          ('edit a message to show it', format('update public.messages set attachment_id = %L where channel_id = %L', c.file, (select channel from cf where k = 'open'))),
          ('rename the object',      format('update storage.objects set name = ''3001/taken.pdf'' where name = %L', c.path)),
          ('delete the object',      format('delete from storage.objects where name = %L', c.path))) v(op, sql) loop
        got := x_.run(att.rl, case when att.k is null then null else pg_temp.u(att.k) end, q.sql);
        insert into x_.res (part, who, tbl, op, verdict, got) values ('6 chat files', att.who, c.k, q.op, x_.verdict(got), got);
      end loop;
      -- Storage's own listing functions, where this database has them.
      for f in select p.oid::regprocedure::text sig, p.proname::text pname, p.proargnames names, p.proargtypes::oid[] types, p.pronargs, p.pronargdefaults
                 from pg_proc p where p.pronamespace = 'storage'::regnamespace and p.proretset
                  and has_function_privilege(att.rl, p.oid, 'execute') loop
        args := '';
        for i in 1..f.pronargs - f.pronargdefaults loop
          args := args || case when i > 1 then ', ' else '' end
            || case when f.names[i] ~* 'bucket' then '''team-files''' when f.names[i] ~* 'prefix' then '''3001/'''
                    when f.types[i-1] = 'integer'::regtype then '1000' else 'null::' || (f.types[i-1]::regtype)::text end;
        end loop;
        got := x_.val(att.rl, case when att.k is null then null else pg_temp.u(att.k) end,
                 format('select count(*)::text from storage.%I(%s) t where t::text like %L', f.pname, args, '%' || split_part(c.path, '/', 2) || '%'));
        insert into x_.res (part, who, tbl, op, verdict, got) values ('6 chat files', att.who, c.k, f.sig,
          case when got = '0' then 'refused' when got ~ '^\d+$' then 'allowed' else x_.verdict(got) end, got);
      end loop;
    end loop;
  end loop;

  -- Every function clients may execute, given the team and the mentors file's
  -- ids: no answer may hold the file's path, name or id. The id alone is not a
  -- leak when it was passed in, so it is not looked for.
  for f in select p.oid, p.proname::text pname, p.pronargs, p.proargnames names, p.proargtypes::oid[] types from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
              and has_function_privilege('authenticated', p.oid, 'execute') order by p.proname loop
    for att in select * from (values ('A student','as'), ('A student lead','al')) v(who, k) loop
      args := '';
      for i in 1..f.pronargs loop
        args := args || case when i > 1 then ', ' else '' end || case
          when f.types[i-1] in ('integer'::regtype, 'bigint'::regtype) and f.names[i] ~* 'team' then '3001'
          when f.types[i-1] = 'uuid'::regtype and f.names[i] ~* 'channel' then (select quote_literal(channel) || '::uuid' from cf where k = 'mentors')
          when f.types[i-1] = 'uuid'::regtype and f.names[i] ~* 'message' then (select quote_literal(message) || '::uuid' from cf where k = 'mentors')
          when f.types[i-1] = 'uuid'::regtype then (select quote_literal(file) || '::uuid' from cf where k = 'mentors')
          when f.types[i-1] = 'uuid[]'::regtype then (select quote_literal(array[file, message]) || '::uuid[]' from cf where k = 'mentors')
          when f.types[i-1] = 'text'::regtype and f.names[i] ~* '(name|path)' then (select quote_literal(path) from cf where k = 'mentors')
          else 'null::' || (f.types[i-1]::regtype)::text end;
      end loop;
      got := x_.val('authenticated', pg_temp.u(att.k), format('select string_agg(t::text, '' '') from public.%I(%s) t', f.pname, args));
      insert into x_.res (part, who, tbl, op, verdict, got) values ('6 chat files', att.who, 'mentors', f.pname || '()',
        case when got ~ 'cfsecret-mentors' or position((select path from cf where k = 'mentors') in coalesce(got, '')) > 0 then 'allowed' else 'refused' end,
        left(coalesce(got, 'null'), 160));
    end loop;
  end loop;

  -- The checks above mean something only if the right people can read: they
  -- see the file's row. Since migration 200 not even they read the stored
  -- object directly (the app gets a 5-minute link from team-file-link), so the
  -- object read is one more attack that must be refused.
  for q in select * from (values
      ('mentor', 'am', 'mentors'), ('team admin', 'aa', 'mentors'), ('mentor', 'am', 'private'), ('student lead', 'al', 'leads'),
      ('student', 'as', 'open'), ('the uploader', 'am', 'mentors not sent')) v(who, k, file) loop
    got := x_.val('authenticated', pg_temp.u(q.k), format(
      'select (select count(*) from public.team_files where id = %L) || ''|'' || (select count(*) from storage.objects where name = %L)',
      (select file from cf where k = q.file), (select path from cf where k = q.file)));
    insert into x_.res (part, who, tbl, op, verdict, got) values ('6 control', q.who, q.file, 'reads row',
      case when split_part(got, '|', 1) = '1' then 'reads' else 'broken' end, got);
    insert into x_.res (part, who, tbl, op, verdict, got) values ('6 chat files', q.who || ' (may read it)', q.file, 'read the object directly',
      case when split_part(got, '|', 2) = '0' then 'refused' when split_part(got, '|', 2) ~ '^\d+$' then 'allowed' else x_.verdict(got) end, got);
  end loop;
end $$;

-- ── 7. The auditor's own rows from when they were a member (migration 196) ───
-- Every row of A that belonged to the mentor now belongs to the auditor, who
-- also still holds an old Ideas edit grant and has stored photos of their own.
create temp table acct (t text primary key);
insert into acct values ('profiles'), ('notification_prefs'), ('notifications'), ('follows'), ('saved_teams'), ('blocks_mutes');
-- Every row of A that names p_from now names p_to.
create or replace function pg_temp.reown(p_from text, p_to text) returns void language plpgsql as $$
declare s record; c record;
begin
  for s in select * from seeded where team = 3001 loop
    for c in select a.attname from pg_attribute a where a.attrelid = ('public.' || quote_ident(s.tbl))::regclass
                and a.attnum > 0 and not a.attisdropped and a.atttypid = 'uuid'::regtype loop
      begin execute format('update public.%I set %I = %L where %I = %L', s.tbl, c.attname, pg_temp.u(p_to), c.attname, pg_temp.u(p_from));
      exception when others then null; end;   -- a one-per-person row they already have
    end loop;
  end loop;
end $$;
set session_replication_role = replica;
select pg_temp.reown('am', 'ax');
delete from public.team_members where user_id = pg_temp.u('ax');
insert into public.idea_members (team_number, user_id) values (3001, pg_temp.u('ax')) on conflict do nothing;
set session_replication_role = origin;
create or replace function pg_temp.own_objects(p_k text) returns void language sql as $$
insert into storage.objects (bucket_id, name, owner, metadata) select b, n, pg_temp.u(p_k), '{"mimetype":"image/jpeg","size":10}'::jsonb
  from (values ('post-media', '3001/' || pg_temp.u(p_k) || '/mine.jpg'), ('post-media', pg_temp.u(p_k) || '/old.jpg'),
               ('team-files', '3001/' || gen_random_uuid() || '.jpg'), ('team-logos', '3001/' || pg_temp.u(p_k) || '.png'),
               ('avatars', pg_temp.u(p_k) || '/me.png')) v(b, n);
$$;
create or replace function pg_temp.attack_own(p_k text, p_who text, p_part text) returns void language plpgsql as $$
declare s record; o record; ucol text; got text; own text; j jsonb; cols text;
begin
  for s in select c.relname::text tbl, c.oid from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
              and c.relname not in (select t from acct) order by 1 loop
    -- Any row naming the auditor in any column, or any row of A's.
    select string_agg(format('%I = %L', a.attname, pg_temp.u(p_k)), ' or ') into own from pg_attribute a
     where a.attrelid = s.oid and a.attnum > 0 and not a.attisdropped and a.atttypid = 'uuid'::regtype;
    own := coalesce(own, 'false');
    for ucol in select a.attname from pg_attribute a where a.attrelid = s.oid and a.attnum > 0 and not a.attisdropped
                  and has_column_privilege('authenticated', s.oid, a.attnum, 'UPDATE') loop
      got := x_.run('authenticated', pg_temp.u(p_k), format('update public.%I set %I = %I', s.tbl, ucol, ucol));
      insert into x_.res (part, who, tbl, op, verdict, got) values (p_part, p_who, s.tbl, 'update ' || ucol, x_.verdict(got), got);
    end loop;
    if has_table_privilege('authenticated', s.oid, 'DELETE') then
      got := x_.run('authenticated', pg_temp.u(p_k), format('delete from public.%I where %s', s.tbl, own));
      insert into x_.res (part, who, tbl, op, verdict, got) values (p_part, p_who, s.tbl, 'delete own', x_.verdict(got), got);
    end if;
    select string_agg(quote_ident(a.attname), ',') into cols from pg_attribute a where a.attrelid = s.oid and a.attnum > 0 and not a.attisdropped
       and a.attgenerated = '' and a.attidentity <> 'a' and has_column_privilege('authenticated', s.oid, a.attnum, 'INSERT') and a.attname <> 'id';
    execute format('select to_jsonb(t) from public.%I t where %s limit 1', s.tbl, own) into j;
    if cols is not null and j is not null then
      got := x_.run('authenticated', pg_temp.u(p_k), format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, %L)', s.tbl, cols, cols, s.tbl, j));
      insert into x_.res (part, who, tbl, op, verdict, got) values (p_part, p_who, s.tbl, 'insert', x_.verdict(got), got);
    end if;
  end loop;
  for o in select bucket_id b, name n from storage.objects where owner = pg_temp.u(p_k) and bucket_id <> 'avatars' loop
    got := x_.run('authenticated', pg_temp.u(p_k), format('delete from storage.objects where bucket_id = %L and name = %L', o.b, o.n));
    insert into x_.res (part, who, tbl, op, verdict, got) values (p_part, p_who, 'object in ' || o.b, 'delete', x_.verdict(got), got);
    got := x_.run('authenticated', pg_temp.u(p_k), format('update storage.objects set metadata = metadata where bucket_id = %L and name = %L', o.b, o.n));
    insert into x_.res (part, who, tbl, op, verdict, got) values (p_part, p_who, 'object in ' || o.b, 'update', x_.verdict(got), got);
    got := x_.run('authenticated', pg_temp.u(p_k), format('insert into storage.objects (bucket_id, name, owner) values (%L, %L, %L)', o.b, regexp_replace(o.n, '[^/]+$', 'new.jpg'), pg_temp.u(p_k)));
    insert into x_.res (part, who, tbl, op, verdict, got) values (p_part, p_who, 'object in ' || o.b, 'insert', x_.verdict(got), got);
  end loop;
  -- Their own account still works: profile, notification settings, photo.
  got := x_.run('authenticated', pg_temp.u(p_k), format('update public.profiles set display_name = display_name where id = %L', pg_temp.u(p_k)));
  insert into x_.res (part, who, tbl, op, verdict, got) values ('7 control', p_who, 'profiles', 'update own', case when got = 'rows=1' then 'reads' else 'broken' end, got);
  got := x_.run('authenticated', pg_temp.u(p_k), format('delete from storage.objects where name = %L', pg_temp.u(p_k) || '/me.png'));
  insert into x_.res (part, who, tbl, op, verdict, got) values ('7 control', p_who, 'own photo', 'delete', case when got = 'rows=1' then 'reads' else 'broken' end, got);
end $$;
select pg_temp.own_objects('ax');
select pg_temp.attack_own('ax', 'A auditor', '7 auditor own');
do $$
declare s record;
begin
  -- A new table a client can write must refuse auditors too.
  for s in select c.relname::text tbl from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
              and (has_table_privilege('authenticated', c.oid, 'DELETE') or has_any_column_privilege('authenticated', c.oid, 'INSERT, UPDATE'))
              and c.relname not in (select t from acct)
              and (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.permissive = 'RESTRICTIVE'
                     and p.policyname in ('auditor_no_insert', 'auditor_no_update', 'auditor_no_delete')) <> 3 loop
    insert into x_.res (part, who, tbl, op, verdict, got) values ('7 auditor own', 'A auditor', s.tbl, 'has no auditor_no_* policies', 'allowed', '');
  end loop;
end $$;

-- ── 8. A former member's own rows (migration 197) ────────────────────────────
-- They were a student lead with an Ideas edit grant, left through the app, and
-- then every row that named the auditor (the mentor's, in section 7) is theirs.
insert into ids values ('af','00000000-0000-0000-0000-0000000aa0f1',3001,'former',false);
insert into public.server_created_accounts (email, expires_at) values ('xtaf@test.invalid', now() + interval '1 hour');
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values (pg_temp.u('af'), 'xtaf@test.invalid', now(), '{"display_name":"User af"}');
insert into public.team_members (team_number, user_id, role) values (3001, pg_temp.u('af'), 'student');
update public.team_members set is_student_lead = true, perm_manage_schedule = true, perm_manage_projects_scouting = true,
       perm_manage_roster = true, perm_budget = true, perm_message_parents = true where user_id = pg_temp.u('af');
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('af'), 'role', 'authenticated')::text, false);
set role authenticated;
delete from public.team_members where user_id = (select auth.uid());
reset role;
select set_config('request.jwt.claims', '', false);
do $$ begin
  if exists (select 1 from public.team_members where user_id = pg_temp.u('af')) then raise exception 'section 8: the student did not leave'; end if;
end $$;
set session_replication_role = replica;
delete from public.team_auditors where user_id = pg_temp.u('ax');
select pg_temp.reown('ax', 'af');
-- Even a leftover grant, as from before 197.
insert into public.idea_members (team_number, user_id) values (3001, pg_temp.u('af')) on conflict do nothing;
set session_replication_role = origin;
select pg_temp.own_objects('af');
select pg_temp.attack_own('af', 'A former member', '8 former own');
do $$
declare s record; f record; col text; got text; args text; i int; n0 int; n1 int; j jsonb; cols text;
begin
  -- A harassing post in every text column the word filter watches: no flag.
  for s in select c.relname::text tbl, string_to_array(encode(g.tgargs, 'escape'), '\000') args from pg_trigger g join pg_class c on c.oid = g.tgrelid
            where g.tgfoid = 'public.check_content_keywords()'::regprocedure and c.relname in (select tbl from seeded where team = 3001) loop
    select string_agg(quote_ident(a.attname), ',') into cols from pg_attribute a where a.attrelid = ('public.' || quote_ident(s.tbl))::regclass and a.attnum > 0
       and not a.attisdropped and a.attgenerated = '' and has_column_privilege('authenticated', a.attrelid, a.attnum, 'INSERT') and a.attname <> 'id';
    execute format('select to_jsonb(t) from public.%I t where ctid = any(%L::tid[]) limit 1', s.tbl, (select ctids from seeded where tbl = s.tbl and team = 3001)) into j;
    if j is null then execute format('select to_jsonb(t) from public.%I t join public.team_owned_tables(3001) o on o.table_name = %L limit 1', s.tbl, s.tbl) into j; end if;
    foreach col in array array_remove(s.args, '') loop
      continue when cols is null or j is null or not (j ? col);
      select count(*) into n0 from public.safety_flags;
      perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('af'), 'role', 'authenticated')::text, true);
      begin
        set local role authenticated;
        execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, %L)', s.tbl, cols, cols, s.tbl, jsonb_set(j, array[col], '(example omitted)'));
        got := 'no error';
      exception when others then got := 'error: ' || sqlerrm; end;
      reset role;
      select count(*) into n1 from public.safety_flags;
      insert into x_.res (part, who, tbl, op, verdict, got) values ('8 former own', 'A former member', s.tbl, 'raise a flag through ' || col,
        case when n1 > n0 then 'allowed' else 'refused' end, got);
    end loop;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  -- Every function clients may execute, with A's team number and ids.
  for f in select p.oid, p.proname::text pname, p.pronargs, p.proargnames names, p.proargtypes::oid[] types from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
              and has_function_privilege('authenticated', p.oid, 'execute') order by p.proname loop
    args := '';
    for i in 1..f.pronargs loop
      args := args || case when i > 1 then ', ' else '' end || case
        when f.types[i-1] in ('integer'::regtype, 'bigint'::regtype) and f.names[i] ~* 'team' then '3001'
        when f.types[i-1] = 'uuid'::regtype and f.names[i] ~* '(user|member|scout|person|student|mentor)' then quote_literal(pg_temp.u('as')) || '::uuid'
        when f.types[i-1] = 'uuid'::regtype then coalesce((select quote_literal(id) || '::uuid' from anchors where team = 3001 and id is not null and f.names[i] ~* k order by length(k) desc limit 1), 'null::uuid')
        when f.types[i-1] = 'uuid[]'::regtype then coalesce((select quote_literal(array_agg(id)) || '::uuid[]' from anchors where team = 3001 and id is not null), 'null::uuid[]')
        when f.types[i-1] = 'boolean'::regtype then 'true'
        else 'null::' || (f.types[i-1]::regtype)::text end;
    end loop;
    got := x_.val('authenticated', pg_temp.u('af'), format('select left(public.%I(%s)::text, 160)', f.pname, args));
    insert into x_.res (part, who, tbl, op, verdict, got) values ('8 former own', 'A former member', f.pname || '(' || args || ')', 'call',
      case when got is null or got in ('false', '[]', '{}', '', '0') or got ~ '"ok": ?false' then 'refused' when got ~ '^error:' then x_.verdict(got)
           when position('3001' in args) = 0 and not exists (select 1 from anchors an where an.team = 3001 and an.id is not null and position(an.id::text in args) > 0)
                and position((pg_temp.u('as'))::text in args) = 0 then 'no target'
           else 'returned' end, coalesce(got, 'null'));
  end loop;
  -- A new team table a client can write must have the guard. Left out: leaving
  -- (team_members), and rows that are a person's own or the server's: their
  -- notifications and dismissed announcements, a claim (made by someone not on
  -- the team yet), reminders sent, and the ended invite links' referrals.
  for s in select c.relname::text tbl from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
              and c.relname not in ('team_members', 'notifications', 'announcement_dismissals', 'team_claims', 'meeting_reminders_sent', 'invite_referrals')
              and (has_table_privilege('authenticated', c.oid, 'DELETE') or has_any_column_privilege('authenticated', c.oid, 'INSERT, UPDATE'))
              and exists (select 1 from public.team_owned_tables(3001) o where o.table_name = c.relname)
              and not exists (select 1 from pg_trigger g where g.tgrelid = c.oid and g.tgname = 'a00_current_member' and g.tgenabled = 'O') loop
    insert into x_.res (part, who, tbl, op, verdict, got) values ('8 former own', 'A former member', s.tbl, 'has no a00_current_member guard', 'allowed', '');
  end loop;
end $$;


-- ── Report ───────────────────────────────────────────────────────────────────
\pset pager off
\echo '== Tables that could not be seeded (not covered by section 1) =='
select tbl, team, err from seed_fail order by tbl, team;
\echo '== Coverage =='
select (select count(distinct tbl) from seeded where team = 3002) as tables_seeded_b,
       (select count(*) from public.team_owned_tables(3002)) as team_owned_tables,
       (select count(*) from x_.res where part like '1%') as table_checks,
       (select count(*) from x_.res where part like '2%') as storage_checks,
       (select count(*) from x_.res where part like '3%') as function_checks;
\echo '== Sections 1-3: anything not refused =='
select part, who, tbl, op, verdict, left(got, 120) got from x_.res
 where part < '4' and verdict <> 'refused' order by part, verdict, tbl, who, op;
\echo '== Section 5: A''s auditor on A''s own team (chat reads expected) =='
select tbl, op, verdict, left(got, 100) got from x_.res
 where part like '5%' and verdict <> 'refused' order by verdict, tbl, op;
\echo '== Sections 6 to 8: anything not refused (controls excepted) =='
select part, who, tbl, op, verdict, left(got, 120) got from x_.res
 where part >= '6' and part < '9' and verdict not in ('refused', 'reads', 'no target') order by part, verdict, tbl, who, op;
\echo '== Section 9: anything not refused while A''s modules are off =='
select who, tbl, op, verdict, left(got, 100) got from x_.res
 where part like '9%' and verdict <> 'refused' order by verdict, tbl, who, op;
\echo '== Section 4: what A''s plain student can do on A''s own team =='
select tbl, op, verdict, left(got, 100) got from x_.res
 where part like '4%' and verdict <> 'refused' order by verdict, tbl, op;
do $$
declare
  r record;
  t int := (select count(*) from x_.res where part < '4');
  n int := (select count(*) from x_.res where part < '4' and verdict in ('allowed', 'returned'));
  o int := (select count(*) from x_.res where part < '4' and verdict = 'other');
  a5 int := (select count(*) from x_.res where part like '5%' and verdict in ('allowed', 'returned'));
begin
  raise notice 'auditor: % checks, % allowed outside chat', (select count(*) from x_.res where part like '5%'), a5;
  if a5 > 0 then raise exception 'cross_team_attack: the auditor could do % things outside chat', a5; end if;
  for r in select part p, count(*) filter (where part not like '%control') n, count(*) filter (where verdict in ('allowed', 'returned')) a,
                  count(*) filter (where verdict = 'other') o, count(*) filter (where verdict = 'broken') b
             from (select case when part like '6%' then 'chat files' when part like '7 auditor%' or (part like '7 control' and who = 'A auditor') then 'auditor''s own rows' else 'former member' end part, verdict, part src from x_.res where part >= '6' and part < '9') z
            group by part order by 1 loop
    raise notice '%: % checks, % allowed, % other errors, % broken controls', r.p, r.n, r.a, r.o, r.b;
    if r.a > 0 then raise exception 'cross_team_attack: % actions succeeded (%)', r.a, r.p; end if;
    if r.b > 0 then raise exception 'cross_team_attack: % controls broken (%)', r.b, r.p; end if;
  end loop;
  raise notice 'cross-team: % checks, % allowed or returned data, % other errors', t, n, o;
  -- Sections 1-3 must refuse everything (migration 190 closed the last ones).
  -- "other" errors (a check or foreign key fired) were reviewed by hand and are
  -- listed above; they never wrote a row.
  if n > 0 then raise exception 'cross_team_attack: % cross-team actions succeeded', n; end if;
  if exists (select 1 from x_.res where part like '9%') then
    raise notice 'modules off: % checks, % allowed, % rows exempt by design (announcements)',
      (select count(*) from x_.res where part like '9%' and verdict <> 'exempt'),
      (select count(*) from x_.res where part like '9%' and verdict = 'allowed'),
      (select count(*) from x_.res where part like '9%' and verdict = 'exempt');
    if exists (select 1 from x_.res where part like '9%' and verdict = 'allowed') then
      raise exception 'cross_team_attack: a module that is off let something through';
    end if;
  end if;
  raise notice 'cross_team_attack: % checks, 0 failed', t;
end $$;
