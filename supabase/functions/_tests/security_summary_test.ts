import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { parseSummary, summarySubject, summaryText } from '../_shared/securitySummary.ts'

const good = {
  attack: { checks: 1293, failed: 0, ok: true },
  audit: { high: 1, critical: 0, packages: ['undici', '@babel/helpers'] },
  advisor: { errors: 0, warnings: 2, names: ['function_search_path_mutable', 'extension_in_public'] },
  run_url: 'https://github.com/autonfrc/auton/actions/runs/123456',
}

Deno.test('a clean summary is accepted, names sorted', () => {
  const s = parseSummary(good)!
  assertEquals(s.audit.packages, ['@babel/helpers', 'undici'])
  assert(summaryText(s).includes('1293 checks, 0 succeeded'))
  assertEquals(summarySubject(s), 'AUTON weekly security check: 1 area needs a look')
})

Deno.test('anything that is not a count or a plain name is refused', () => {
  assertEquals(parseSummary({ ...good, audit: { ...good.audit, packages: ['<a href=x>'] } }), null)
  assertEquals(parseSummary({ ...good, advisor: { ...good.advisor, names: ['Table public.x has RLS'] } }), null)
  assertEquals(parseSummary({ ...good, attack: { ...good.attack, checks: -1 } }), null)
  assertEquals(parseSummary({ ...good, attack: { ...good.attack, checks: 1.5 } }), null)
  assertEquals(parseSummary({ ...good, run_url: 'https://evil.example/runs/1' }), null)
  assertEquals(parseSummary({ ...good, audit: { ...good.audit, packages: Array(41).fill('a') } }), null)
  assertEquals(parseSummary(null), null)
})

Deno.test('all clear subject', () => {
  const s = parseSummary({ ...good, audit: { high: 0, critical: 0, packages: [] }, advisor: { errors: 0, warnings: 0, names: [] } })!
  assertEquals(summarySubject(s), 'AUTON weekly security check: all clear')
})

Deno.test('a suite that did not run is never all clear', () => {
  const s = parseSummary({ ...good, attack: { checks: 0, failed: 0, ok: false }, audit: { high: 0, critical: 0, packages: [] }, advisor: { errors: 0, warnings: 0, names: [] } })!
  assert(summarySubject(s).includes('need'))
})
