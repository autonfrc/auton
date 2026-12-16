// Limits for files in the team-files bucket, shared by upload-file (before
// the upload) and register-file (after it, against what storage holds).
export const MAX_FILE_BYTES   = 25 * 1024 * 1024           // 25 MB
export const TEAM_QUOTA_BYTES = 2  * 1024 * 1024 * 1024    // 2 GB
// NOTE: quota check does SELECT size_bytes FROM team_files WHERE team_number = $1
// and sums in JS. Move to a DB-side SUM aggregate if a team exceeds ~500 files.

export const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'application/pdf',
  'text/plain', 'text/csv',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'model/step', 'application/step',
  'model/iges', 'application/iges',
  'application/octet-stream',  // CAD fallback — validated against extension list
])

// For application/octet-stream, one of these extensions is required.
// Also used as the canonical extension for the storage path.
export const ALLOWED_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'gif', 'webp',
  'pdf', 'txt', 'csv',
  'doc', 'docx', 'xls', 'xlsx',
  'step', 'stp', 'iges', 'igs', 'sldprt', 'sldasm',
])

// T7 (2026-11-19): the type must fit the extension. application/octet-stream
// (what browsers send for CAD files they do not know) is accepted only for the
// CAD extensions; a ".jpg" sent as octet-stream, or a ".png" sent as a PDF, is
// refused. Checked by upload-file (declared type) and register-file (the type
// storage recorded for the uploaded object).
const CAD = ['application/octet-stream']
const TYPES_BY_EXT: Record<string, string[]> = {
  jpg: ['image/jpeg'], jpeg: ['image/jpeg'], png: ['image/png'], gif: ['image/gif'], webp: ['image/webp'],
  pdf: ['application/pdf'],
  txt: ['text/plain'], csv: ['text/csv', 'text/plain', 'application/vnd.ms-excel'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xls: ['application/vnd.ms-excel'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  step: ['model/step', 'application/step', ...CAD], stp: ['model/step', 'application/step', ...CAD],
  iges: ['model/iges', 'application/iges', ...CAD], igs: ['model/iges', 'application/iges', ...CAD],
  sldprt: CAD, sldasm: CAD,
}

/** True when `mime` is an accepted type for a file ending in `.ext`. */
export function mimeFitsExtension(mime: string, ext: string): boolean {
  return (TYPES_BY_EXT[ext.toLowerCase()] ?? []).includes(mime.toLowerCase().trim())
}
