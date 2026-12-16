// QR hand-off for offline scouting (owner, 2026-11-25; docs/plans/offline-scouting.md
// section 3). A scout whose phone has no signal shows their waiting entries as
// QR codes; a scouting lead's phone scans them and uploads them later through
// import_scouting_entries (migration 185), keeping the scout as the author.
//
// Format: compact JSON -> UTF-8 -> deflate-raw (shared/offline/deflate;
// uncompressed in an old browser) -> base45 (QR's own alphanumeric alphabet).
// Split into codes of at most CHUNK characters, each starting
// "AQ1:<set>:<n>:<of>:<Z|R>:" (Z compressed, R raw; QR alphanumeric has no lowercase). A code carries only what
// an entry needs: answers, match, team, form version, client id and the
// scout's user id. No names or emails.

/** What a QR code carries for one entry (the app's queued entry has more fields). */
export type QrEntry = {
  client_id: string; scout_id: string; season: number; event_key: string; match_key: string; target_team: number
  team_number: number; data: Record<string, unknown>; d?: string; scout_mode: string; form_version_id: string | null; sig?: string | null
}
import { canDeflate, deflateRaw, inflateRaw } from './deflate'

export const CHUNK = 1400
const B45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:'

export function base45Encode(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 2) {
    if (i + 1 < bytes.length) {
      let x = bytes[i] * 256 + bytes[i + 1]
      const c = x % 45; x = (x - c) / 45
      const d = x % 45; const e = (x - d) / 45
      out += B45[c] + B45[d] + B45[e]
    } else {
      const x = bytes[i]
      out += B45[x % 45] + B45[Math.floor(x / 45)]
    }
  }
  return out
}

export function base45Decode(s: string): Uint8Array {
  const out: number[] = []
  for (let i = 0; i < s.length; i += 3) {
    const c = B45.indexOf(s[i]), d = B45.indexOf(s[i + 1])
    if (c < 0 || d < 0) throw new Error('bad code')
    if (i + 2 < s.length) {
      const e = B45.indexOf(s[i + 2]); if (e < 0) throw new Error('bad code')
      const x = c + d * 45 + e * 2025
      if (x > 0xffff) throw new Error('bad code')
      out.push(x >> 8, x & 0xff)
    } else {
      const x = c + d * 45
      if (x > 0xff) throw new Error('bad code')
      out.push(x)
    }
  }
  return new Uint8Array(out)
}

// [client_id, scout_id, season, event_key, match_key, target_team, d, scout_mode, form_version_id, sig]
type Packed = [string, string, number, string, string, number, string, string, string | null, string | null]
const pack = (e: QrEntry): Packed => [e.client_id, e.scout_id, e.season, e.event_key, e.match_key, e.target_team,
  e.d ?? JSON.stringify(e.data), e.scout_mode, e.form_version_id, e.sig ?? null]

/** QR code texts for these entries (all from one team). */
export async function encodeEntries(entries: QrEntry[], team: number): Promise<string[]> {
  const json = JSON.stringify({ v: 1, t: team, e: entries.map(pack) })
  let bytes: Uint8Array = new TextEncoder().encode(json)
  let mode = 'R'
  if (canDeflate()) { bytes = await deflateRaw(bytes); mode = 'Z' }
  const body = base45Encode(bytes)
  const set = Array.from({ length: 6 }, () => B45[Math.floor(Math.random() * 36)]).join('')
  const parts: string[] = []
  for (let i = 0; i < body.length; i += CHUNK) parts.push(body.slice(i, i + CHUNK))
  return parts.map((p, i) => `AQ1:${set}:${i + 1}:${parts.length}:${mode}:${p}`)
}

export type ScannedEntry = QrEntry

/** Collects scanned codes; complete when every part of a set is in. */
export class QrCollector {
  private sets = new Map<string, { of: number; mode: string; parts: Map<number, string> }>()

  /** Adds one scanned text. Returns the set's progress, or null when it isn't an AUTON code. */
  add(text: string): { set: string; have: number; of: number; isNew: boolean } | null {
    const m = /^AQ1:([0-9A-Z]{6}):(\d{1,3}):(\d{1,3}):([ZR]):(.+)$/s.exec(text.trim())
    if (!m) return null
    const [, set, n, of, mode, body] = m
    const total = Number(of), idx = Number(n)
    if (idx < 1 || idx > total || total > 200) return null
    let s = this.sets.get(set)
    if (!s) { s = { of: total, mode, parts: new Map() }; this.sets.set(set, s) }
    const isNew = !s.parts.has(idx)
    s.parts.set(idx, body)
    return { set, have: s.parts.size, of: s.of, isNew }
  }

  /** The entries of a complete set. */
  async entries(set: string): Promise<{ team: number; entries: ScannedEntry[] }> {
    const s = this.sets.get(set)
    if (!s || s.parts.size !== s.of) throw new Error('incomplete')
    const body = Array.from({ length: s.of }, (_, i) => s.parts.get(i + 1)!).join('')
    let bytes = base45Decode(body)
    if (s.mode === 'Z') {
      if (!canDeflate()) throw new Error('This browser cannot read compressed codes.')
      bytes = await inflateRaw(bytes)
    }
    const obj = JSON.parse(new TextDecoder().decode(bytes)) as { v: number; t: number; e: Packed[] }
    if (obj.v !== 1 || !Number.isInteger(obj.t) || !Array.isArray(obj.e)) throw new Error('bad code')
    const uuid = /^[0-9a-f-]{36}$/i
    const entries = obj.e.filter((p) => Array.isArray(p) && uuid.test(String(p[0])) && uuid.test(String(p[1])) && typeof p[6] === 'string').map((p) => {
      let data: Record<string, unknown> = {}
      try { const v = JSON.parse(p[6]); if (v && typeof v === 'object' && !Array.isArray(v)) data = v } catch { /* the server refuses it */ }
      return {
        client_id: String(p[0]), scout_id: String(p[1]), season: Number(p[2]), event_key: String(p[3]), match_key: String(p[4]),
        target_team: Number(p[5]), d: p[6], data, scout_mode: String(p[7] ?? 'free'), form_version_id: p[8] ? String(p[8]) : null,
        sig: p[9] ? String(p[9]) : null, team_number: obj.t,
      }
    })
    return { team: obj.t, entries }
  }
}
