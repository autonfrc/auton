// Pressed state is colour or opacity only (owner's iPhone report, 2026-12-15:
// a press scale moved buttons and cut their 1px edges): no transform, border
// or size change on press anywhere, and taps never wait for double-tap zoom.
declare const require: (m: string) => any
declare const __dirname: string
const fs = require('fs') as { readdirSync(d: string, o: { withFileTypes: true }): { name: string; isDirectory(): boolean }[]; readFileSync(f: string, e: string): string }
const path = require('path') as { join(...p: string[]): string }

const ROOT = path.join(__dirname, '..', '..')
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8')
function files(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { if (e.name !== '__tests__' && e.name !== 'node_modules') files(p, out) }
    else if (/\.tsx?$/.test(e.name)) out.push(p)
  }
  return out
}

describe('press states', () => {
  const html = read('app/+html.tsx')
  it('.pf-press changes only opacity', () => {
    const rule = html.match(/\.pf-press\{([^}]*)\}/)?.[1] ?? ''
    expect(rule).toMatch(/opacity/)
    expect(rule).not.toMatch(/transform|scale|border|width|height|padding|margin/)
  })
  it('taps use touch-action: manipulation, and pinch zoom stays on', () => {
    expect(html).toMatch(/:where\(html,body[^)]*\)\{touch-action:manipulation\}/)
    expect(html).not.toMatch(/maximum-scale|user-scalable\s*=\s*no/)
  })
  it('no screen scales or moves a control while it is pressed', () => {
    const bad = [...files('app'), ...files('components'), ...files('shared')].filter((f) =>
      /pressed[^\n]{0,40}(scale|translate)|(scale|translate)[^\n]{0,40}pressed/.test(read(f)))
    expect(bad).toEqual([])
  })
})
