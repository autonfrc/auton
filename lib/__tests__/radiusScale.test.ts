// The corner scale (owner, 2026-11-15): every corner is a step of
// theme.radius (cell 0, tag 2, control 4, panel 6, full). No element keeps a
// value of its own, so this fails on a numeric corner anywhere in the app,
// on the retired sm/md/lg/pill names, and on a CSS corner that is not a step.
import { theme } from '../theme'
// Node built-ins, typed locally (the app's tsconfig has no Node types).
declare const require: (m: string) => any
declare const __dirname: string
const fs = require('fs') as { readdirSync(d: string, o: { withFileTypes: true }): { name: string; isDirectory(): boolean }[]; readFileSync(f: string, e: string): string }
const path = require('path') as { join(...p: string[]): string; relative(a: string, b: string): string; sep: string }

const ROOT = path.join(__dirname, '..', '..')
// Permanently disabled Board/Feed/Discover screens (SOCIAL_ENABLED = false):
// their code is left untouched (CLAUDE.md).
const FROZEN = /app[\\/]\(app\)[\\/](feed|discover|add-link)\.tsx$|app[\\/]\(app\)[\\/]board[\\/]/

function files(dir: string): string[] {
  const out: string[] = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { if (e.name !== '__tests__' && e.name !== 'node_modules') out.push(...files(p)) }
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p)
  }
  return out
}

const SOURCES = ['app', 'components', 'lib', 'shared'].flatMap(d => files(path.join(ROOT, d))).filter(p => !FROZEN.test(p))

describe('corner scale', () => {
  it('has the five steps', () => {
    expect(theme.radius.cell).toBe(0)
    expect(theme.radius.tag).toBe(2)
    expect(theme.radius.control).toBe(4)
    expect(theme.radius.panel).toBe(6)
    expect(theme.radius.full).toBeGreaterThan(999)
  })

  it('no numeric corner outside the scale (drawn icons excepted)', () => {
    const bad: string[] = []
    for (const f of SOURCES) {
      if (f.endsWith(path.join('shared', 'ui', 'theme.ts'))) continue
      fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (line.includes('drawn icon')) return
        if (/[bB]order\w*Radius(=\{|\s*:)\s*'?(?!0\b)\d+(\.\d+)?(px)?'?(?![\w.])/.test(line)) bad.push(`${path.relative(ROOT, f)}:${i + 1}: ${line.trim()}`)
      })
    }
    expect(bad).toEqual([])
  })

  it('no retired radius names outside the disabled social screens', () => {
    const bad: string[] = []
    for (const f of SOURCES) {
      fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/theme\.radius\.(sm|md|lg|xl|pill)\b/.test(line)) bad.push(`${path.relative(ROOT, f)}:${i + 1}`)
      })
    }
    expect(bad).toEqual([])
  })

  it('CSS corners in app/+html.tsx are steps', () => {
    const css = fs.readFileSync(path.join(ROOT, 'app', '+html.tsx'), 'utf8')
    const values = [...css.matchAll(/border-radius:\s*([^;!}]+)/g)].map(m => m[1].trim())
    expect(values.length).toBeGreaterThan(0)
    for (const v of values) expect(['0', '9999px', 'var(--r-panel)', 'var(--r-control)', 'var(--r-tag)']).toContain(v)
    expect(css).toContain('--r-panel: 6px')
    expect(css).toContain('--r-control: 4px')
    expect(css).toContain('--r-tag: 2px')
  })
})
