// React hydration error #418 (2026-11-11): the static HTML is rendered with no
// window (width 0), so any layout that branches on React Native's
// useWindowDimensions renders differently on the first client render. Every
// width lookup goes through useSsrSafeWindowDimensions (lib/useHydrated.ts),
// which reports 0 x 0 until mount. This test keeps it that way.
// Node built-ins, typed locally (the app's tsconfig has no Node types).
declare const require: (m: string) => any
declare const __dirname: string
const fs = require('fs') as { readdirSync(d: string, o: { withFileTypes: true }): { name: string; isDirectory(): boolean }[]; readFileSync(f: string, e: string): string }
const path = require('path') as { join(...p: string[]): string; relative(a: string, b: string): string }

const ROOT = path.join(__dirname, '..', '..')
function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === '__tests__' || e.name === 'node_modules' ? [] : walk(p)
    return /\.(ts|tsx)$/.test(e.name) ? [p] : []
  })
}

it('no screen or component imports useWindowDimensions from react-native directly', () => {
  const offenders = ['app', 'components', 'lib', 'shared']
    .flatMap((d) => walk(path.join(ROOT, d)))
    .filter((f) => !f.endsWith(path.join('lib', 'useHydrated.ts')))
    .filter((f) => /import\s*\{[^}]*\buseWindowDimensions\b[^}]*\}\s*from\s*'react-native'/.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(ROOT, f))
  expect(offenders).toEqual([])
})
