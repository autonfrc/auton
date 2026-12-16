// Full export of one team's data (CTO feedback Phase 4): every row the team
// owns as JSON and CSV, plus the team's Storage files, zipped, stored in the
// private team-exports bucket, one row per zip part in team_exports.
//
// What is in it comes from team_export_data() (migration 151): every table
// with the team's number and everything hanging off those rows, minus bearer
// tokens and IP addresses. Files come from team_storage_objects().
//
// A part holds at most PART_LIMIT bytes of files (Storage refuses uploads
// over 50 MB on this plan), so a big team gets several zips. Parts are built
// one at a time so only one is ever in memory.
import { strToU8, zipSync } from 'fflate'
import { toCsv } from './csv.ts'

// deno-lint-ignore no-explicit-any
type Admin = any

export const EXPORT_BUCKET = 'team-exports'
export const PART_LIMIT = 40 * 1024 * 1024

export type StoredExport = {
  exportId: string
  parts: { path: string; size: number }[]
  expiresAt: string
  files: number
  rows: number
}

const README = (team: number, when: string, parts: number) => `AUTON team data export
Team ${team}, made ${when} (UTC). ${parts} zip part(s); every part has this README.

data/export.json   everything in one file: the team row, the current members
                   (people), and every table of team data
data/<table>.json  one file per table
csv/<table>.csv    the same tables as spreadsheets
files/<bucket>/... the team's uploaded files: team files, pit photos and
                   build-log photos (spread across the parts)

message_archive    UNSENT AND EDITED CHAT MESSAGES. kind "unsent": what a
                   message said before it was unsent (its row in messages is
                   blank). kind "edited": the text an edit replaced. kind
                   "file_removed": a file was deleted from the message. kind
                   "channel_deleted": a message in a channel that was deleted
                   (season rollover included). Each row is kept for one year
                   after archived_at, then deleted.
team_auditors      the team's auditors (read-only on chat, not members)

user ids: data/people.json lists the current members. A row whose person
column is empty belongs to a former member (their account was deleted; the
app shows "Former member").

Left out on purpose: invite and unsubscribe tokens, auditor code hashes, review tokens and IP
addresses (credentials or abuse records, not your team's content), and
short-lived sign-in codes.
`

/** Build the export, upload every part, record it. Throws on failure, leaving nothing behind. */
export async function buildAndStoreExport(
  admin: Admin, team: number, reason: 'in_app' | 'contract_end', ttlDays: number,
): Promise<StoredExport> {
  const { data, error } = await admin.rpc('team_export_data', { p_team: team })
  if (error || !data) throw new Error(`team_export_data failed: ${error?.message ?? 'no data'}`)
  const { data: objects, error: objErr } = await admin.rpc('team_storage_objects', { p_team: team })
  if (objErr) throw new Error(`team_storage_objects failed: ${objErr.message}`)
  const files = ((objects ?? []) as { bucket_id: string; object_name: string; size_bytes: number | null }[])
    .filter((o) => o.bucket_id !== EXPORT_BUCKET)

  // Plan the parts: part 1 carries the data, files fill parts by size.
  const plan: (typeof files)[] = [[]]
  let used = 0
  for (const f of files) {
    const size = Number(f.size_bytes ?? 0)
    if (used + size > PART_LIMIT && plan[plan.length - 1].length > 0) { plan.push([]); used = 0 }
    plan[plan.length - 1].push(f)
    used += size
  }

  const exportId = crypto.randomUUID()
  const when = new Date().toISOString().replace('T', ' ').slice(0, 16)
  const tables = (data.tables ?? {}) as Record<string, Record<string, unknown>[]>
  let rows = 0
  for (const t of Object.values(tables)) rows += t.length
  const uploaded: { path: string; size: number }[] = []

  try {
    for (let i = 0; i < plan.length; i++) {
      const zipFiles: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
        'README.txt': strToU8(README(team, when, plan.length)),
      }
      if (i === 0) {
        zipFiles['data/export.json'] = strToU8(JSON.stringify(data, null, 2))
        zipFiles['data/people.json'] = strToU8(JSON.stringify(data.people ?? [], null, 2))
        zipFiles['data/team.json'] = strToU8(JSON.stringify(data.team ?? null, null, 2))
        for (const [name, list] of Object.entries(tables)) {
          zipFiles[`data/${name}.json`] = strToU8(JSON.stringify(list, null, 2))
          zipFiles[`csv/${name}.csv`] = strToU8(toCsv(list))
        }
      }
      for (const f of plan[i]) {
        const { data: blob, error: dlErr } = await admin.storage.from(f.bucket_id).download(f.object_name)
        if (dlErr || !blob) throw new Error(`download failed for a ${f.bucket_id} object`)
        // Stored, not deflated: photos and PDFs are already compressed.
        zipFiles[`files/${f.bucket_id}/${f.object_name}`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }]
      }
      const zipped = zipSync(zipFiles, { level: 6 })
      const path = `${team}/${exportId}-part${i + 1}-of-${plan.length}.zip`
      const { error: upErr } = await admin.storage.from(EXPORT_BUCKET)
        .upload(path, zipped, { contentType: 'application/zip', upsert: false })
      if (upErr) throw new Error(`upload failed: ${upErr.message}`)
      uploaded.push({ path, size: zipped.byteLength })
    }

    const expiresAt = new Date(Date.now() + ttlDays * 86_400_000).toISOString()
    const { error: insErr } = await admin.from('team_exports').insert(uploaded.map((u, i) => ({
      export_id: exportId, team_number: team, reason, part: i + 1, parts: uploaded.length,
      storage_path: u.path, size_bytes: u.size, expires_at: expiresAt,
    })))
    if (insErr) throw new Error(`team_exports insert failed: ${insErr.message}`)
    return { exportId, parts: uploaded, expiresAt, files: files.length, rows }
  } catch (e) {
    if (uploaded.length) await admin.storage.from(EXPORT_BUCKET).remove(uploaded.map((u) => u.path))
    throw e
  }
}

/** Short-lived download links for every part of one stored, unexpired export. */
export async function exportLinks(admin: Admin, team: number, exportId: string, seconds: number) {
  const { data: parts } = await admin.from('team_exports')
    .select('part, parts, storage_path, size_bytes, expires_at, created_at, reason')
    .eq('team_number', team).eq('export_id', exportId).gt('expires_at', new Date().toISOString())
    .order('part')
  const links: { part: number; parts: number; url: string; size_bytes: number }[] = []
  for (const p of parts ?? []) {
    const name = `auton-team-${team}-export-part${p.part}-of-${p.parts}.zip`
    const { data, error } = await admin.storage.from(EXPORT_BUCKET).createSignedUrl(p.storage_path, seconds, { download: name })
    if (error || !data?.signedUrl) throw new Error('could not sign a download link')
    links.push({ part: p.part, parts: p.parts, url: data.signedUrl, size_bytes: p.size_bytes })
  }
  return links
}

/** Delete every stored export part past its expiry (files first, then rows). */
export async function deleteExpiredExports(admin: Admin): Promise<number> {
  const { data: expired } = await admin.from('team_exports')
    .select('id, storage_path').lte('expires_at', new Date().toISOString()).limit(500)
  if (!expired?.length) return 0
  const { error } = await admin.storage.from(EXPORT_BUCKET).remove(expired.map((e: { storage_path: string }) => e.storage_path))
  if (error) throw new Error(`could not remove expired exports: ${error.message}`)
  await admin.from('team_exports').delete().in('id', expired.map((e: { id: string }) => e.id))
  return expired.length
}
