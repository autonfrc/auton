// Raw deflate for the QR codes, web version (native: deflate.ts): the browser's own streams.

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const w = stream.writable.getWriter()
  // A damaged code fails the read below; the same error on the writer is not news.
  w.write(bytes as unknown as BufferSource).catch(() => {}); w.close().catch(() => {})
  return new Uint8Array(await new Response(stream.readable).arrayBuffer())
}

/** Browsers from before 2023 have no CompressionStream: codes go uncompressed. */
export const canDeflate = (): boolean => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined'
export const deflateRaw = (b: Uint8Array): Promise<Uint8Array> => pipe(b, new CompressionStream('deflate-raw' as CompressionFormat))
export const inflateRaw = (b: Uint8Array): Promise<Uint8Array> => pipe(b, new DecompressionStream('deflate-raw' as CompressionFormat))
