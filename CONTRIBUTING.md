# Contributing to AUTON

Thank you for helping. A few rules keep AUTON safe for the students who use it.

## Developer Certificate of Origin (required)

Every commit must be signed off under the Developer Certificate of Origin 1.1
(https://developercertificate.org). Signing off certifies that you wrote the
change, or otherwise have the right to submit it under this project's license.
Add the line with `git commit -s`:

    Signed-off-by: Your Name <you@example.com>

Pull requests with unsigned commits cannot be merged. Contributions are licensed
under the same terms as the project (AGPL-3.0 with the section 7 terms in `LICENSE`).

## Before you open a pull request

- `npm test` and `npx tsc --noEmit` pass; `npm run test:functions` if you touched
  `supabase/functions/`.
- Database changes come as a new migration file, never an edit to an old one.
  Every new table has row-level security on, with no access until you grant it
  on purpose. Add a check to the attack suite for anything a user could reach.
- Never put a secret in code, in an `EXPO_PUBLIC_` variable, or in a test.
- Keep personal data to the minimum: no birth dates, phone numbers, addresses or
  location. Ask in an issue before adding any new personal field.
- No ads, trackers or analytics that fingerprint.

## Reporting a security problem

Do not open a public issue. See `SECURITY.md`.
