// Team files open only through the team-file-link function (migration 200):
// the app never signs a team file itself. Owner, 2026-12-14.
// Node built-ins, typed locally (the app's tsconfig has no Node types).
declare const require: (m: string) => any
declare const __dirname: string
const fs = require('fs') as { readdirSync(d: string, o: { withFileTypes: true }): { name: string; isDirectory(): boolean }[]; readFileSync(f: string, e: string): string }
const path = require('path') as { join(...p: string[]): string; relative(a: string, b: string): string }

const mockInvoke = jest.fn()
jest.mock('../supabase', () => ({ supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) } } }))
import { getTeamFileLink, StorageAccessError, TEAM_FILE_LINK_SECONDS } from '../teamFiles'

beforeEach(() => mockInvoke.mockReset())

test('asks the function for one file by id and returns its link', async () => {
  mockInvoke.mockResolvedValue({ data: { url: 'https://x/sign/f?token=t', expires_in: 300 }, error: null })
  await expect(getTeamFileLink('f-id')).resolves.toBe('https://x/sign/f?token=t')
  expect(mockInvoke).toHaveBeenCalledWith('team-file-link', { body: { file_id: 'f-id' } })
})

test('not found or not theirs is an access error; anything else is a plain error', async () => {
  for (const status of [400, 403, 404]) {
    mockInvoke.mockResolvedValue({ data: null, error: { context: { status } } })
    await expect(getTeamFileLink('f')).rejects.toBeInstanceOf(StorageAccessError)
  }
  mockInvoke.mockResolvedValue({ data: null, error: { message: 'Failed to fetch' } })
  await expect(getTeamFileLink('f')).rejects.not.toBeInstanceOf(StorageAccessError)
})

test('links last 5 minutes, the same as the function', () => {
  expect(TEAM_FILE_LINK_SECONDS).toBe(300)
  const shared = fs.readFileSync(path.join(__dirname, '../../supabase/functions/_shared/fileLink.ts'), 'utf8')
  expect(shared).toMatch(/TEAM_FILE_LINK_SECONDS = 5 \* 60/)
})

test('no app code signs or downloads a team file directly, except pit and robot photos', () => {
  const root = path.join(__dirname, '../..')
  const hits: string[] = []
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { if (e.name !== '__tests__' && e.name !== 'node_modules') walk(p) }
      else if (/\.tsx?$/.test(e.name) && /from\(\s*['"]team-files['"]\s*\)\s*\.\s*(createSignedUrl|download)/.test(fs.readFileSync(p, 'utf8')))
        hits.push(path.relative(root, p).replace(/\\/g, '/'))
    }
  }
  for (const d of ['app', 'components', 'lib']) walk(path.join(root, d))
  expect(hits).toEqual(['app/(app)/pit-data.tsx'])
})
