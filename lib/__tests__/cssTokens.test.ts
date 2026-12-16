// Native colours come from lib/cssTokens.ts, generated from app/+html.tsx's :root
// (native item 8). This fails when a token changes on the web and the table was
// not regenerated (node scripts/gen-css-tokens.mjs), and checks cv() on native.
declare const require: (m: string) => any
declare const __dirname: string
const fs = require('fs') as { readFileSync(f: string, e: string): string }
const path = require('path') as { join(...p: string[]): string }
import { CSS_TOKENS } from '../cssTokens'

jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }))
import { cv } from '../cv'

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'app', '+html.tsx'), 'utf8')
const web: Record<string, string> = {}
for (const m of html.matchAll(/^\s*--([a-z0-9-]+):\s*(#[0-9A-Fa-f]{3,8}|rgba?\([^)]*\))\s*;/gm)) web[m[1]] = m[2].replace(/\s+/g, '')

describe('CSS tokens for native', () => {
  it('match app/+html.tsx exactly', () => {
    expect(CSS_TOKENS).toEqual(web)
  })
  it('cv() on native returns the token, not the stale fallback', () => {
    expect(cv('var(--panel)', '#21282F')).toBe(web.panel)
    expect(cv('var(--muted)', '#8A9099')).toBe(web.muted)
  })
  it('cv() falls back only for an unknown variable', () => {
    expect(cv('var(--no-such-token)', '#123456')).toBe('#123456')
  })
})

describe('one cv()', () => {
  it('no screen defines its own cv (import it from lib/cv)', () => {
    const fsx = require('fs') as { readdirSync(d: string, o: { withFileTypes: true }): { name: string; isDirectory(): boolean }[]; readFileSync(f: string, e: string): string }
    const ROOT = path.join(__dirname, '..', '..')
    const walk = (d: string): string[] => fsx.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? (['__tests__', 'node_modules'].includes(e.name) ? [] : walk(path.join(d, e.name))) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : [])
    const bad = ['app', 'components', 'lib', 'shared'].flatMap((d) => walk(path.join(ROOT, d)))
      .filter((f) => f !== path.join(ROOT, 'shared', 'ui', 'cv.ts') &&/^(export )?function cv\(/m.test(fsx.readFileSync(f, 'utf8')))
    expect(bad).toEqual([])
  })
})
