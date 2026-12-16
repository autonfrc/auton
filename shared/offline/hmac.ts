import { hmacSha256 } from './hmacSha256'

// The pure part of entry signing (lib/offline/signing.ts), with no Supabase import.

/** The exact message the server checks (import_scouting_entries, migration 186: scout_mode included). */
export function signedMessage(e: { client_id: string; scout_id: string; team_number: number; season: number; event_key: string;
  match_key: string; target_team: number; form_version_id: string | null; scout_mode: string }, d: string): string {
  return [e.client_id, e.scout_id, String(e.team_number), String(e.season), e.event_key, e.match_key, String(e.target_team), e.form_version_id ?? '', e.scout_mode, d].join('|')
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const fromHex = (h: string) => new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16)))

export async function hmacHex(keyHex: string, message: string): Promise<string> {
  return hex(await hmacSha256(fromHex(keyHex), new TextEncoder().encode(message)))
}

