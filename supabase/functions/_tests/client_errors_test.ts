// Error reports (owner, 2026-11-24; migration 181): scrubbing, routes, frames, fingerprints.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { cleanReport, ownFrames, routePattern, scrub, fingerprint } from '../_shared/clientErrors.ts'

Deno.test('scrub removes emails, urls, ids, tokens, numbers and long quoted text', () => {
  const s = scrub('Failed for jane.doe+x@school.org at https://app.autonfrc.com/meeting/3f2c1a9e-1234-4abc-9def-0123456789ab team 4456 token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc phone 555-123-4567 said "my name is Jane Doe and I live nearby"')
  assert(!s.includes('jane'), s); assert(!s.includes('autonfrc'), s); assert(!s.includes('4456'), s)
  assert(!s.includes('eyJ'), s); assert(!s.includes('555'), s); assert(!s.includes('Jane Doe'), s)
  assert(s.includes('<email>') && s.includes('<url>') && s.includes('<n>') && s.includes('<token>'), s)
})

Deno.test('route patterns drop ids, numbers, queries and hashes', () => {
  assertEquals(routePattern('/meeting/3f2c1a9e-1234-4abc-9def-0123456789ab?x=1#y'), '/meeting/[id]')
  assertEquals(routePattern('/profile/4456'), '/profile/[n]')
  assertEquals(routePattern('/settings/team'), '/settings/team')
  assertEquals(routePattern('/unsubscribe/' + 'a'.repeat(64)), '/unsubscribe/[id]')
})

Deno.test('only our own bundle frames are kept, as file:line', () => {
  const f = ownFrames('at x (https://app.autonfrc.com/_expo/static/js/web/entry-abc123.js:12:345)\nat y (https://evil.example/x.js:1:1)\nat z (chrome-extension://abc/inject.js:3:4)')
  assertEquals(f, 'entry-abc123.js:12:345')
})

Deno.test('cleanReport caps and validates; junk is rejected', () => {
  assertEquals(cleanReport({}), null)
  const r = cleanReport({ type: 'TypeError<script>', message: 'x'.repeat(5000), route: '/home', browser: 'Chrome 131', os: 'Windows', build: 'entry-abc' })!
  assertEquals(r.type, 'TypeErrorscript')
  assert(r.message.length <= 300)
  assertEquals(r.route, '/home')
})

Deno.test('the same error on the same route has the same fingerprint', async () => {
  const a = cleanReport({ type: 'TypeError', message: 'Cannot read x of team 1234', route: '/home' })!
  const b = cleanReport({ type: 'TypeError', message: 'Cannot read x of team 9876', route: '/home' })!
  assertEquals(await fingerprint(a), await fingerprint(b))
  assertEquals((await fingerprint(a)).length, 64)
})

Deno.test('captcha measurements pass the server scrub unchanged', () => {
  for (const m of ['error c110600', 'token in 10-20s', 'after retry, token in over 40s', 'no token after 10s', 'script failed to load']) {
    assertEquals(scrub(m), m)
  }
})
