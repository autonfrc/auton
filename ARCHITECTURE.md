# Architecture

## Pieces

- **Web app** (`app/`, `components/`, `lib/`): React Native with Expo Router,
  exported as a static web site. It talks to Supabase with the public anon key
  and the signed-in user's token only. It never holds a secret.
- **Database** (`supabase/migrations/0001_baseline.sql`): PostgreSQL. Row-level
  security is on for every table and denies by default; clients get only the
  column grants they need. Columns that decide access (roles, permissions,
  admin flags) also have triggers that refuse changes from clients. The audit
  log is append-only.
- **Edge Functions** (`supabase/functions/`, Deno): everything that needs a
  secret or another service: The Blue Alliance, Statbotics, email, AI
  summaries, account deletion. User-facing functions check the caller's token;
  admin functions check a shared key; the few public ones take a single-use
  token and refuse GET.
- **Realtime**: private broadcast topics per team, chat channel and user. Events
  carry ids only; screens re-read through the normal row-level security.
- **Offline scouting**: entries are saved on the device first and uploaded later,
  or handed to a lead as signed QR codes.

## Data ownership

An account belongs to the person (login, name, avatar, settings). Everything
created inside a team belongs to the team. An account is on at most one team.

## Role model

| Role | Who | Can |
|---|---|---|
| `team_admin` | Exactly one per team, approved through a reviewed claim | Everything, including governance: approving mentors, the backup admin, transfer, mentor code, season rollover, export and deletion, safety contacts |
| `mentor` | An adult approved by the team admin | Schedule, projects and scouting, roster operations, budget, parent contacts and messaging, student-lead permissions |
| `student` | Joined with the team's student code | Their own sign-ins and hours, scouting, chat; nothing else by default |
| `student` + student-lead label | A student an adult marked as a lead | Only the permissions an adult turned on for them (schedule, projects and scouting, roster, budget, messaging parents) |
| `pending_mentor` | Signed up with the mentor code, not yet approved | Nothing in the team |

Adults hold their powers by role; a student holds a permission only with the
student-lead label and the flag on. The database helpers `is_team_member`,
`is_team_adult`, `is_team_admin` and `has_team_perm` are the single source of
these answers; policies and functions ask them rather than comparing role names.

## Safety

There are no one-to-one messages between adults and students: team channels only.
Text is checked by a keyword filter (lists not published, see README). Harassment
is refused and flagged; first-person self-harm is saved and flagged to the
team's safety contacts only, and the writer sees a 988 support card.
