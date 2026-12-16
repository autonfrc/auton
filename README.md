# AUTON

AUTON is a free app for FIRST Robotics Competition (FRC) teams: a private team
dashboard (meetings, kiosk and code sign-in, hours, schedule, roster, projects,
build log, team chat, parent emails) and a competition engine (match and pit
scouting with offline QR hand-off, match day, a pick board, team lookups).

The official hosted version is **https://autonfrc.com**. It is free for every
team, and sponsorships keep it that way.

## Why it is open source

Teams, mentors, schools and parents should be able to check how AUTON works and
that it is safe, not just take our word for it. Every access rule lives in the
database (row-level security on every table, default deny), and you can read
each one in `supabase/migrations/0001_baseline.sql` and test it with the attack
suite in `supabase/tests/`.

## What is in this repository

| Path | What it is |
|---|---|
| `app/`, `components/`, `lib/`, `shared/` | The web app (React Native + Expo Router, web first) |
| `supabase/migrations/0001_baseline.sql` | The whole database schema: tables, RLS policies, functions, triggers |
| `supabase/functions/` | Edge Functions (Deno): everything that needs a secret or another service |
| `supabase/tests/` | The cross-team attack suite and its local setup |
| `supabase/seed.sql` | The 2026 season's scouting configuration |
| `ARCHITECTURE.md` | How the pieces fit, and the role model |

## Self-hosting

You need Node.js 20+, the Supabase CLI and a Supabase project of your own.

1. `npm install`
2. Copy `.env.example` to `.env` and fill in your project's URL and anon
   (publishable) key, and a Cloudflare Turnstile site key if you use one.
3. Apply the schema and seed: `npx supabase link --project-ref <your ref>`,
   then `npx supabase db push` and run `supabase/seed.sql` in the SQL editor.
4. Set the Edge Function secrets you need (`npx supabase secrets set NAME=value`):
   `SYNC_ADMIN_KEY`, `DB_TRIGGER_KEY` and `CRON_KEY` (three different random
   values; also store `DB_TRIGGER_KEY` and `CRON_KEY` as Vault secrets of the
   same names, plus `auton_functions_url` = `https://<your ref>.supabase.co/functions/v1`,
   which the database triggers and the scheduled jobs (pg_cron) call), `PUBLIC_APP_ORIGIN`
   (your app's address), `TBA_API_KEY` (The Blue Alliance), `RESEND_API_KEY` and
   the `*_EMAIL_FROM` addresses (email), and optionally `ANTHROPIC_API_KEY`
   (AI summaries), `NEXUS_API_KEY`, `FIRST_API_USERNAME` / `FIRST_API_TOKEN`.
5. Deploy the functions: `npx supabase functions deploy`. The functions listed
   with `verify_jwt = false` in `supabase/config.toml` must be deployed with
   `--no-verify-jwt`; the admin ones check `SYNC_ADMIN_KEY` themselves.
6. Change the addresses in `lib/origins.ts` to your own domain.
7. Run it: `npx expo start` (press `w`), or build with `npx expo export -p web`.

**Keyword lists.** AUTON's word lists for profanity, slurs, harassment and
self-harm phrases are not published (publishing them would make them easy to
get around). `supabase/functions/_shared/filterTerms.ts` and the database
functions `content_keyword_category`, `safety_phrase_list` and
`safety_text_check` ship empty: nothing is blocked or flagged until you add
your own lists.

**Tests.** Run `npx expo start` once first (it generates `expo-env.d.ts` and the typed
routes). Then `npm test` (unit), `npx tsc --noEmit` (types),
`npm run test:functions` (Edge Function logic, Deno). The attack suite runs on
a local PostgreSQL: load `supabase/tests/local_setup.sql` and the baseline into
a throwaway database, then run `supabase/tests/cross_team_attack.sql`.

## License

GNU Affero General Public License v3, with additional terms under section 7
(see `LICENSE`): every copy you run for users must show **"Built on AUTON"**
with a link to https://autonfrc.com (7(b)), a modified version must use its own
name and logo (7(c)), and the license grants no trademark rights (7(e)).

## Trademark

The AUTON name and logo are not licensed for your use. A fork or a modified
version you host must be renamed and use its own logo (it still shows "Built on
AUTON" as the license requires).

## Security

See `SECURITY.md`. Please report vulnerabilities to support@autonfrc.com.
