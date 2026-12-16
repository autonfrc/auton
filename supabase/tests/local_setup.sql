-- Setup for the SQL tests in this folder, on a THROWAWAY local database built
-- from a schema-only dump (never production, never production data).
--
-- A schema-only dump has the storage buckets' table but none of its rows, and
-- the fixtures insert storage objects, which need their bucket. Run this once
-- after loading the schema (and the extras), before any test file:
--
--   psql -d <throwaway db> -f <backup>-full-schema.sql
--   psql -d <throwaway db> -f <backup>-extras.sql
--   psql -d <throwaway db> -f supabase/tests/local_setup.sql
--   psql -d <throwaway db> -v ON_ERROR_STOP=1 -f supabase/tests/<test>.sql
--
-- Each test file adds fixture rows that it does not remove, so give every test
-- file its own fresh database.
insert into storage.buckets (id, name, public) values
  ('avatars', 'avatars', false),
  ('team-files', 'team-files', false),
  ('post-media', 'post-media', false),
  ('team-exports', 'team-exports', false),
  ('team-logos', 'team-logos', true)
on conflict (id) do nothing;

-- Supabase gives service_role BYPASSRLS and keeps pgcrypto in the "extensions"
-- schema; a plain local Postgres has neither.
alter role service_role bypassrls;
create schema if not exists extensions;
create extension if not exists pgcrypto schema extensions;
create extension if not exists "uuid-ossp" schema extensions;

-- Bucket settings are row data, so a schema-only copy lacks them; these mirror
-- migration 165 (avatars: JPEG/PNG/WebP, 2 MB).
update storage.buckets set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'],
       file_size_limit = 2097152
 where id = 'avatars';

-- Realtime (migration 168): a schema-only dump has no realtime schema. These
-- mirror production's realtime.messages columns (not partitioned here),
-- realtime.topic() and realtime.send() exactly as read from the live project
-- on 2026-11-10, with Supabase's grants and RLS on.
create schema if not exists realtime;
grant usage on schema realtime to anon, authenticated, service_role;
create table if not exists realtime.messages (
  topic text not null,
  extension text not null,
  payload jsonb,
  event text,
  private boolean default false,
  updated_at timestamp without time zone not null default timezone('utc', now()),
  inserted_at timestamp without time zone not null default timezone('utc', now()),
  id uuid not null default gen_random_uuid(),
  binary_payload bytea,
  skip_broadcast boolean default false,
  expires_at timestamp without time zone
);
alter table realtime.messages enable row level security;
grant select, insert, update on realtime.messages to anon, authenticated, service_role;
create or replace function realtime.topic() returns text language sql stable as $$
  select nullif(current_setting('realtime.topic', true), '')::text;
$$;
create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true)
returns void language plpgsql as $$
declare generated_id uuid; final_payload jsonb;
begin
  begin
    generated_id := gen_random_uuid();
    if payload ? 'id' then final_payload := payload;
    else final_payload := jsonb_set(payload, '{id}', to_jsonb(generated_id)); end if;
    execute format('SET LOCAL realtime.topic TO %L', topic);
    insert into realtime.messages (id, payload, event, topic, private, extension)
    values (generated_id, final_payload, event, topic, private, 'broadcast');
  exception when others then
    raise warning 'WarnSendingBroadcastMessage: %', sqlerrm;
  end;
end $$;

-- pg_cron (migration 201): a plain local Postgres has no pg_cron. A stand-in
-- with the same table and functions, so 201 schedules its jobs here and the
-- tests can check them. Nothing runs them.
do $$
begin
  if to_regnamespace('cron') is null
     and not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create schema cron;
    create table cron.job (
      jobid bigserial primary key, schedule text not null, command text not null,
      nodename text not null default 'localhost', nodeport integer not null default 5432,
      database text not null default current_database(), username text not null default current_user,
      active boolean not null default true, jobname text unique);
    create function cron.schedule(job_name text, schedule text, command text) returns bigint
      language sql as $f$
        insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
        on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
        returning jobid $f$;
    create function cron.unschedule(job_name text) returns boolean
      language sql as $f$ with d as (delete from cron.job where jobname = job_name returning 1) select exists (select 1 from d) $f$;
  end if;
end $$;
