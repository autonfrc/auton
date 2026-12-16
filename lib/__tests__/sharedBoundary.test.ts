// Boundaries for code shared by AUTON and AUTON Scout (docs/plans/auton-scout.md).
// 1. shared/ imports only itself and a short list of packages: never a Supabase
//    client, never app/, lib/ or components/ (Scout must not pull in the main
//    app, its database or its keys).
// 2. apps/scout imports only shared/ and its own files (once it exists).
// Node built-ins, typed locally (the app's tsconfig has no Node types).
declare const __dirname: string
const fs = jest.requireActual('fs') as { existsSync(p: string): boolean; readFileSync(f: string, e: string): string; readdirSync(d: string, o: { withFileTypes: true }): { name: string; isDirectory(): boolean }[] }
const path = jest.requireActual('path') as { join(...p: string[]): string; resolve(...p: string[]): string; dirname(p: string): string; relative(a: string, b: string): string; sep: string }

const ROOT = path.join(__dirname, '..', '..')
const SHARED = path.join(ROOT, 'shared')
const SCOUT = path.join(ROOT, 'apps', 'scout')

function walk(d: string): string[] {
  if (!fs.existsSync(d)) return []
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === 'node_modules' || e.name === '.expo' || e.name === 'dist' ? [] : walk(path.join(d, e.name)))
      : /\.(ts|tsx|js|mjs)$/.test(e.name) ? [path.join(d, e.name)] : [])
}

function specifiers(src: string): string[] {
  const out: string[] = []
  const re = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) out.push(m[1] ?? m[2] ?? m[3] ?? m[4])
  return out
}

const SHARED_PACKAGES = new Set(['react', 'react-native', 'react-native-svg', 'fflate', 'expo-crypto'])

describe('shared/ boundary', () => {
  const files = walk(SHARED)
  it('has the shared form code', () => {
    expect(files.map((f) => path.relative(SHARED, f).split(path.sep).join('/'))).toEqual(expect.arrayContaining([
      'forms/matchForm.ts', 'forms/pitForm.ts', 'forms/formEntry.ts', 'forms/csv.ts', 'forms/seasonTypes.ts',
      'offline/qr.ts', 'offline/hmac.ts', 'ui/FieldInput.tsx',
    ]))
  })
  it('imports only shared/ files and allowed packages', () => {
    const bad: string[] = []
    for (const f of files) {
      for (const s of specifiers(fs.readFileSync(f, 'utf8'))) {
        if (s.startsWith('.')) {
          const target = path.resolve(path.dirname(f), s)
          if (!target.startsWith(SHARED + path.sep)) bad.push(`${path.relative(ROOT, f)} -> ${s}`)
        } else if (!SHARED_PACKAGES.has(s)) bad.push(`${path.relative(ROOT, f)} -> ${s}`)
      }
    }
    expect(bad).toEqual([])
  })
  it('never uses Supabase in code (comments may mention it)', () => {
    const code = (f: string) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
    expect(files.filter((f) => /supabase/i.test(code(f))).map((f) => path.relative(ROOT, f))).toEqual([])
  })
  it('catches a bad import (the checker itself works)', () => {
    expect(specifiers("import { supabase } from '../../lib/supabase'\nexport * from './x'\nconst a = require('fs')")).toEqual(['../../lib/supabase', './x', 'fs'])
  })
})

describe('apps/scout boundary', () => {
  it('imports only shared/ and its own files', () => {
    const bad: string[] = []
    for (const f of walk(SCOUT)) {
      for (const s of specifiers(fs.readFileSync(f, 'utf8'))) {
        if (!s.startsWith('.')) continue
        const target = path.resolve(path.dirname(f), s)
        if (!target.startsWith(SCOUT + path.sep) && !target.startsWith(SHARED + path.sep)) bad.push(`${path.relative(ROOT, f)} -> ${s}`)
      }
    }
    expect(bad).toEqual([])
  })
})
