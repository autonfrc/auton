// The weekly security summary (owner, 2026-12-10): what the
// security-weekly workflow may send to security-summary, and the email it
// becomes. Counts and finding NAMES only: never a finding's detail, a table
// row, a path, a token or anything typed by a person. Pure, no Deno APIs.

export interface SecuritySummary {
  attack: { checks: number; failed: number; ok: boolean }
  audit: { high: number; critical: number; packages: string[] }
  advisor: { errors: number; warnings: number; names: string[] }
  run_url: string | null
}

const NAME = /^[A-Za-z0-9@/._-]{1,80}$/
const RUN_URL = /^https:\/\/github\.com\/autonfrc\/auton\/actions\/runs\/\d{1,20}$/
const count = (v: unknown): number | null => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < 1_000_000 ? (v as number) : null)
const names = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length <= 40 && v.every((x) => typeof x === 'string' && NAME.test(x)) ? [...new Set(v as string[])].sort() : null

/** The summary if every field is a count or a plain name, else null. */
export function parseSummary(body: unknown): SecuritySummary | null {
  const b = body as Record<string, Record<string, unknown>> | null
  if (!b || typeof b !== 'object') return null
  const a = b.attack, au = b.audit, ad = b.advisor
  if (!a || !au || !ad) return null
  const checks = count(a.checks), failed = count(a.failed)
  const high = count(au.high), critical = count(au.critical), pk = names(au.packages)
  const errors = count(ad.errors), warnings = count(ad.warnings), an = names(ad.names)
  if ([checks, failed, high, critical, errors, warnings].some((x) => x === null) || !pk || !an || typeof a.ok !== 'boolean') return null
  const url = (b as Record<string, unknown>).run_url
  if (url !== undefined && url !== null && (typeof url !== 'string' || !RUN_URL.test(url))) return null
  return {
    attack: { checks: checks!, failed: failed!, ok: a.ok as boolean },
    audit: { high: high!, critical: critical!, packages: pk },
    advisor: { errors: errors!, warnings: warnings!, names: an },
    run_url: (url as string | undefined) ?? null,
  }
}

export function summarySubject(s: SecuritySummary): string {
  const problems = (s.attack.ok && s.attack.failed === 0 ? 0 : 1) + (s.audit.high + s.audit.critical > 0 ? 1 : 0) + (s.advisor.errors > 0 ? 1 : 0)
  return problems ? `AUTON weekly security check: ${problems === 1 ? '1 area needs' : problems + ' areas need'} a look` : 'AUTON weekly security check: all clear'
}

export function summaryText(s: SecuritySummary): string {
  const lines = [
    'Weekly security check',
    '',
    `Cross-team attack suite: ${s.attack.ok ? 'ran' : 'DID NOT RUN'}, ${s.attack.checks} checks, ${s.attack.failed} succeeded that should not have.`,
    `npm audit: ${s.audit.critical} critical, ${s.audit.high} high.${s.audit.packages.length ? ' Packages: ' + s.audit.packages.join(', ') + '.' : ''}`,
    `Supabase security advisor: ${s.advisor.errors} errors, ${s.advisor.warnings} warnings.${s.advisor.names.length ? ' Findings: ' + s.advisor.names.join(', ') + '.' : ''}`,
  ]
  if (s.run_url) lines.push('', `Details: ${s.run_url}`)
  return lines.join('\n')
}
