import { supabase } from './supabase'

export type TeamFile = {
  id:           string
  team_number:  number
  uploader_id:  string | null
  filename:     string
  title:        string | null
  storage_path: string
  size_bytes:   number
  mime_type:    string
  context:      string
  context_id:   string | null
  created_at:   string
}

export async function fetchTeamFiles(teamNumber: number): Promise<TeamFile[]> {
  const { data, error } = await supabase
    .from('team_files')
    .select('*')
    .eq('team_number', teamNumber)
    .eq('context', 'files')
    .order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  return (data ?? []) as TeamFile[]
}

export async function fetchCardFiles(cardId: string, teamNumber: number): Promise<TeamFile[]> {
  const { data, error } = await supabase
    .from('team_files')
    .select('*')
    .eq('team_number', teamNumber)
    .eq('context', 'ideas')
    .eq('context_id', cardId)
    .order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  return (data ?? []) as TeamFile[]
}

/**
 * Files attached to one context row — a sub-team, a project, an idea card.
 * Generalises fetchCardFiles, which is the same query with 'ideas' hardcoded.
 *
 * NOTE: team_files.context_id is a UUID column, so `contextId` must be a real
 * uuid. Contexts whose subject is a team NUMBER (general, pit_scouting,
 * our_robot) store null there and are fetched by context alone.
 */
export async function fetchContextFiles(
  teamNumber: number,
  context: string,
  contextId: string | null,
): Promise<TeamFile[]> {
  let q = supabase
    .from('team_files')
    .select('*')
    .eq('team_number', teamNumber)
    .eq('context', context)
  // .is() vs .eq(): `= NULL` never matches in SQL, so a null contextId has to
  // be queried with IS NULL or the caller silently gets zero rows.
  q = contextId === null ? q.is('context_id', null) : q.eq('context_id', contextId)
  const { data, error } = await q.order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  return (data ?? []) as TeamFile[]
}

// Thrown when the storage API rejects the request (RLS block, object not found, 403).
// Distinct from a network/server error so callers can show "Access denied" vs "try again".
export class StorageAccessError extends Error {
  constructor(msg: string) { super(msg); this.name = 'StorageAccessError' }
}

// A link to a team file lasts 5 minutes (owner, 2026-12-14): a file someone
// loses access to stops opening soon after. It is made when the person taps, so
// the short life costs nothing. The team-file-link function makes it; the
// function's own copy of this number is supabase/functions/_shared/fileLink.ts.
export const TEAM_FILE_LINK_SECONDS = 5 * 60

// A 5-minute link to one team file, from the team-file-link Edge Function
// (migration 200: no client can read a chat file's stored object, so the app
// never signs a team file itself). The function looks the file up as the
// signed-in person, so who may open it is decided by the file's read policy.
// Throws StorageAccessError when the file is not found or not theirs to open;
// plain Error for network failures, so the caller can show distinct messages.
export async function getTeamFileLink(fileId: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke('team-file-link', { body: { file_id: fileId } })
  if (!error && typeof data?.url === 'string') return data.url as string
  const status = (error as any)?.context?.status as number | undefined
  if (status === 400 || status === 403 || status === 404)
    throw new StorageAccessError('access denied')
  throw new Error('Could not create download URL')
}

// A signed link for a photo bucket that grants the caller a SELECT policy on
// storage.objects (avatars via migration 050, see lib/avatars.ts; build log
// photos via 115). An hour: these are shown on screen, not opened. Team files
// never come here: they use getTeamFileLink.
// Throws StorageAccessError for 400/403 (RLS block or object not found); plain
// Error for network failures.
export async function getSignedDownloadUrl(storagePath: string, bucket: 'avatars' | 'post-media'): Promise<string> {
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(storagePath, 3600)
  if (error || !data?.signedUrl) {
    const status = (error as any)?.status as number | undefined
    if (status === 400 || status === 403)
      throw new StorageAccessError(error?.message ?? 'access denied')
    throw new Error(error?.message ?? 'Could not create download URL')
  }
  return data.signedUrl
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function fileIcon(mimeType: string): string {
  if (mimeType.startsWith('image/'))                        return '🖼'
  if (mimeType === 'application/pdf')                       return '📄'
  if (mimeType.startsWith('text/'))                         return '📝'
  if (mimeType.includes('spreadsheet') || mimeType.includes('excel')) return '📊'
  if (mimeType.includes('word') || mimeType.includes('document'))     return '📝'
  if (mimeType.includes('step') || mimeType.includes('iges') || mimeType === 'application/octet-stream') return '📐'
  return '📎'
}
