// HMAC-SHA-256, native version (web: hmacSha256.web.ts). Android's and iOS's JS engine
// has no Web Crypto, so this is RFC 2104 over expo-crypto's SHA-256 (2026-12-01: without
// it no entry saved on a phone app was signed, and SHOW AS QR stayed off).
import { CryptoDigestAlgorithm, digest } from 'expo-crypto'

export const canSign = (): boolean => true

const BLOCK = 64
const sha256 = async (b: Uint8Array) => new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, b as unknown as BufferSource))
const join = (a: Uint8Array, b: Uint8Array) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o }

export async function hmacSha256(key: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  const k = new Uint8Array(BLOCK)
  k.set(key.length > BLOCK ? await sha256(key) : key)
  return sha256(join(k.map((x) => x ^ 0x5c), await sha256(join(k.map((x) => x ^ 0x36), message))))
}
