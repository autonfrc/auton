// A link to a team file lasts 5 minutes (owner, 2026-12-14): a file someone
// loses access to stops opening soon after. The app's lib/teamFiles.ts uses
// the same number.
export const TEAM_FILE_LINK_SECONDS = 5 * 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// The request body is { file_id: <uuid> } and nothing else is read.
export function fileIdFrom(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const id = (body as Record<string, unknown>).file_id
  return typeof id === 'string' && UUID.test(id) ? id.toLowerCase() : null
}
