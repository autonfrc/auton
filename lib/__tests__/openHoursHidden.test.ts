// Open-hours records (migration 205, owner's decision 1) are meetings rows with
// kind = 'open', one per team and shop day. They must never show where meetings
// are listed (Schedule, Home, notifications, pickers, reminders). Every read of
// `meetings` in app code and in the reminder function must filter
// `.eq('kind', 'meeting')`, unless it is listed below with the reason it needs
// open records too.
/* eslint-disable @typescript-eslint/no-explicit-any */
declare const require: (m: string) => any
declare const __dirname: string
const fs = require('fs') as {
  readFileSync(f: string, e: string): string
  readdirSync(d: string, o: { withFileTypes: true }): { name: string; isDirectory(): boolean }[]
}
const path = require('path') as {
  resolve(...p: string[]): string; join(...p: string[]): string; posix: { join(...p: string[]): string }
}

const ROOT = path.resolve(__dirname, '../..')
const DIRS = ['app', 'lib', 'components', 'supabase/functions']

// file -> why its meetings reads include open-hours records
const ALLOWED: Record<string, string> = {
  'lib/useHours.ts': 'hours: open-hours sessions count like any other',
  'app/(app)/meeting/[id].tsx': 'one meeting by id: the attendance page of an open-hours day',
  'lib/meetingExtend.ts': 'updates one meeting by id (open records refuse client updates)',
  'supabase/functions/team-csv/index.ts': 'hours CSV: open-hours sessions count',
}

function files(dir: string): string[] {
  const out: string[] = []
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '__tests__' || e.name === '_tests') continue
      out.push(...files(rel))
    } else if (/\.(ts|tsx)$/.test(e.name)) out.push(rel)
  }
  return out
}

describe('open-hours records stay out of meeting lists', () => {
  const reads: { file: string; line: number; filtered: boolean }[] = []
  for (const f of DIRS.flatMap(files)) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
    const re = /\.from\(['"]meetings['"]\)/g
    let m: RegExpExecArray | null
    while ((m = re.exec(src))) {
      // The query chain: up to the end of the statement or a blank line.
      const rest = src.slice(m.index, m.index + 700)
      const chain = rest.split(/\n\s*\n|;\n/)[0]
      if (!/\.select\(/.test(chain) || /\.(insert|update|upsert|delete)\(/.test(chain)) continue // writes
      reads.push({ file: f, line: src.slice(0, m.index).split('\n').length, filtered: /\.eq\(\s*['"]kind['"]\s*,\s*['"]meeting['"]\s*\)/.test(chain) })
    }
  }

  it('finds the meeting reads it checks', () => {
    expect(reads.length).toBeGreaterThanOrEqual(8)
  })

  it.each(['lib/useMeetings.ts', 'lib/usePersonalNotifications.ts', 'components/ui/SetupChecklist.tsx',
           'app/(app)/(team)/build-log/new.tsx', 'supabase/functions/send-meeting-reminders/index.ts'])(
    '%s filters every meetings read', (file) => {
      const mine = reads.filter((r) => r.file === file)
      expect(mine.length).toBeGreaterThan(0)
      expect(mine.filter((r) => !r.filtered)).toEqual([])
    })

  it('every other meetings read filters kind or is allowed with a reason', () => {
    const bad = reads.filter((r) => !r.filtered && !ALLOWED[r.file]).map((r) => `${r.file}:${r.line}`)
    expect(bad).toEqual([])
  })
})
