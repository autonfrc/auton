// HMAC-SHA-256, web version (native: hmacSha256.ts): the browser's Web Crypto.

export const canSign = (): boolean => typeof crypto !== 'undefined' && !!crypto.subtle

export async function hmacSha256(key: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', key as unknown as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, message as unknown as BufferSource))
}
