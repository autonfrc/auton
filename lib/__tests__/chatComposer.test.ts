// Chat composer on phones (owner, 2026-12-16): both composers sit in the bottom
// bar, and opening + POLL does not focus the question (no keyboard until the
// person taps a field).
declare const require: (m: string) => any
declare const __dirname: string
const fs = require('fs') as { readFileSync(f: string, e: string): string }
const path = require('path') as { join(...p: string[]): string }
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'app', '(app)', 'channel', '[channelId].tsx'), 'utf8')

it('both composers are inside the bottom bar', () => {
  expect(src.match(/<ComposerBar phone=/g)?.length).toBe(2)
})
it('the poll question does not take focus when + POLL opens', () => {
  const q = src.slice(src.indexOf('placeholder="Poll question"'), src.indexOf('placeholder="Poll question"') + 120)
  expect(q).not.toMatch(/autoFocus/)
})
it('lists keep the newest message in view when they shrink', () => {
  expect(src.match(/\{\.\.\.stick(Messages|Items)\}/g)?.length).toBe(2)
})
