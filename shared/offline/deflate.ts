// Raw deflate for the QR codes, native version (web: deflate.web.ts). Android's and iOS's JS
// engine has no CompressionStream, so this is fflate (the same RFC 1951 bytes): a code made
// on either kind of phone is read by the other.
import { deflateSync, Inflate } from 'fflate'

/** Far above any real hand-off; a crafted code must not expand without end. */
const MAX = 5_000_000

export const canDeflate = (): boolean => true
export const deflateRaw = async (b: Uint8Array): Promise<Uint8Array> => deflateSync(b)

export async function inflateRaw(b: Uint8Array): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let size = 0
  let done = false
  const s = new Inflate((chunk, final) => { size += chunk.length; if (size > MAX) throw new Error('too big'); parts.push(chunk); done = done || final })
  for (let i = 0; i < b.length; i += 4096) s.push(b.subarray(i, i + 4096), i + 4096 >= b.length)
  if (!done) throw new Error('bad code')
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
