// Every dialog is the shared ModalSheet, with ONE scroller (owner, 2026-12-03:
// phone dialogs that would not scroll on iPhone). This keeps them from drifting.
declare const require: (m: string) => any
declare const __dirname: string
const fs = require('fs') as { readFileSync(f: string, e: string): string; readdirSync(d: string, o: object): { name: string; isDirectory(): boolean }[] }
const path = require('path') as { join(...p: string[]): string; relative(a: string, b: string): string }

const ROOT = path.join(__dirname, '..', '..')
const FROZEN = /(feed|discover|add-link)\.tsx$|[\/]board[\/]/
function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === '__tests__' || e.name === 'node_modules' ? [] : walk(p)
    return p.endsWith('.tsx') && !FROZEN.test(p) ? [p] : []
  })
}
const files = [...walk(path.join(ROOT, 'app')), ...walk(path.join(ROOT, 'components')), ...walk(path.join(ROOT, 'shared'))]
const rel = (f: string) => path.relative(ROOT, f).split(String.fromCharCode(92)).join('/')

// Not dialogs: photo lightboxes, and menus / popups anchored to what was tapped.
const MOTION_MODAL_OK = new Set([
  'components/ui/ModalSheet.tsx',
  'app/(app)/(team)/build-log/[id].tsx', // photo lightbox
  'app/(app)/pit-data.tsx', // photo lightbox
  'app/(app)/channel/[channelId].tsx', // message menu (anchored)
  'components/matchday/DayPlan.tsx', // block details beside the block (desktop; phones use ModalSheet)
])

describe('dialogs', () => {
  it('every dialog is the shared ModalSheet', () => {
    const bad = files.filter((f) => /<MotionModal\b/.test(fs.readFileSync(f, 'utf8')) && !MOTION_MODAL_OK.has(rel(f))).map(rel)
    expect(bad).toEqual([])
  })
  it('a dialog body never holds its own scroller', () => {
    const bad: string[] = []
    for (const f of files) {
      const s = fs.readFileSync(f, 'utf8')
      const re = /<ModalSheet\b/g
      let m: RegExpExecArray | null
      while ((m = re.exec(s))) {
        const end = s.indexOf('</ModalSheet>', m.index)
        if (end < 0) continue
        const block = s.slice(m.index, end)
        if (/<ScrollView\b|<FlatList\b|<ScrollBox\b|maxHeight:/.test(block)) bad.push(`${rel(f)}:${s.slice(0, m.index).split('\n').length}`)
      }
    }
    expect(bad).toEqual([])
  })
  it('no -webkit-overflow-scrolling (WebKit scrollers stayed dead until a tap)', () => {
    const css = fs.readFileSync(path.join(ROOT, 'app', '+html.tsx'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).not.toMatch(/-webkit-overflow-scrolling\s*:/)
    expect(files.filter((f) => /WebkitOverflowScrolling/.test(fs.readFileSync(f, 'utf8'))).map(rel)).toEqual([])
  })
})
