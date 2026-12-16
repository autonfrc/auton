// QR hand-off (lib/offline/qr.ts): entries -> codes -> drawn QR -> read back
// (jsQR, as a lead's phone does) -> the same entries.
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digest: async (alg: string, data: Uint8Array) => (globalThis as unknown as { crypto: Crypto }).crypto.subtle.digest(alg, data as unknown as BufferSource),
}))
import qrcode from 'qrcode-generator'
import jsQR from 'jsqr'
import { base45Decode, base45Encode, encodeEntries, QrCollector, CHUNK } from '../offline/qr'
import type { QueuedEntry } from '../offline/queue'
import { hmacHex, signedMessage } from '../offline/hmac'
import * as nativeHmac from '../offline/hmacSha256'
import * as webHmac from '../offline/hmacSha256.web'
import * as nativeZ from '../offline/deflate'
import * as webZ from '../offline/deflate.web'

const uuid = (n: number) => `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`
const entry = (n: number, notes = 'Fast intake.'): QueuedEntry => ({
  client_id: uuid(n), user_id: uuid(900), kind: 'own', team_number: 4456, season: 2026, event_key: '2026caven',
  match_key: `2026caven_qm${n}`, target_team: 192, scout_id: uuid(900), scout_mode: 'assigned', form_version_id: uuid(7),
  data: { auto_scored: n % 5, teleop_scored: n, climb: 'high', notes, auto_route: { points: [[0.1, 0.8], [0.4, 0.5], [0.7, 0.2]] } },
  saved_at: 0, status: 'waiting',
})

/** Draws a code the way a phone screen shows it and reads it back with jsQR. */
function scan(text: string): string | null {
  const qr = qrcode(0, 'M')
  qr.addData(text, 'Alphanumeric')
  qr.make()
  const n = qr.getModuleCount(), cell = 4, quiet = 4, size = (n + quiet * 2) * cell
  const px = new Uint8ClampedArray(size * size * 4).fill(255)
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (!qr.isDark(r, c)) continue
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      const i = (((r + quiet) * cell + y) * size + (c + quiet) * cell + x) * 4
      px[i] = px[i + 1] = px[i + 2] = 0
    }
  }
  return jsQR(px, size, size)?.data ?? null
}

describe('offline QR hand-off', () => {
  it('base45 round-trips any bytes', () => {
    const b = new Uint8Array([0, 1, 2, 254, 255, 128, 64, 7])
    expect(Array.from(base45Decode(base45Encode(b)))).toEqual(Array.from(b))
    expect(base45Encode(new TextEncoder().encode('AB'))).toBe('BB8') // RFC 9285 example
  })

  it('three entries fit one code, which scans back to the same entries', async () => {
    const codes = await encodeEntries([entry(1), entry(2), entry(3)], 4456)
    expect(codes.length).toBe(1)
    const read = scan(codes[0])
    expect(read).toBe(codes[0])
    const c = new QrCollector()
    const p = c.add(read!)!
    expect(p).toMatchObject({ have: 1, of: 1 })
    const out = await c.entries(p.set)
    expect(out.team).toBe(4456)
    expect(out.entries.map((e) => e.client_id)).toEqual([uuid(1), uuid(2), uuid(3)])
    expect(out.entries[1].data).toEqual(entry(2).data)
    expect(out.entries[0]).toMatchObject({ scout_id: uuid(900), match_key: '2026caven_qm1', target_team: 192, form_version_id: uuid(7), team_number: 4456 })
  })

  it('a big set splits into numbered codes that assemble in any order', async () => {
    const many = Array.from({ length: 40 }, (_, i) => entry(i + 1, Array.from({ length: 12 }, (_, k) => ((i + 3) * 2654435761 * (k + 1) % 4294967296).toString(36)).join(' ')))
    const codes = await encodeEntries(many, 4456)
    expect(codes.length).toBeGreaterThan(1)
    for (const t of codes) expect(t.length).toBeLessThanOrEqual(CHUNK + 24)
    const c = new QrCollector()
    let last: ReturnType<QrCollector['add']> = null
    for (const t of [...codes].reverse()) { last = c.add(scan(t)!); expect(last).not.toBeNull() }
    expect(last).toMatchObject({ have: codes.length, of: codes.length })
    const repeat = c.add(codes[0])!
    expect(repeat.isNew).toBe(false)
    const out = await c.entries(last!.set)
    expect(out.entries).toHaveLength(40)
    expect(out.entries[39].data.notes).toBe(many[39].data.notes)
  })

  it('ignores codes that are not AUTON entries and refuses an incomplete set', async () => {
    const c = new QrCollector()
    expect(c.add('https://example.com')).toBeNull()
    expect(c.add('AQ1:ABCDEF:2:1:Z:00')).toBeNull()
    const p = c.add('AQ1:ABCDEF:1:2:R:00')!
    await expect(c.entries(p.set)).rejects.toThrow('incomplete')
  })
})

describe('signed entries (lib/offline/signing.ts)', () => {
  it('HMAC-SHA-256 matches RFC 4231 test case 2 (same as the database)', async () => {
    const keyHex = Array.from(new TextEncoder().encode('Jefe'), (b) => b.toString(16).padStart(2, '0')).join('')
    expect(await hmacHex(keyHex, 'what do ya want for nothing?')).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843')
  })
  it('the signed message is the fields the server checks, in order', () => {
    expect(signedMessage({ client_id: 'c', scout_id: 's', team_number: 4456, season: 2026, event_key: 'e', match_key: 'm', target_team: 254, form_version_id: null, scout_mode: 'assigned' }, '{"a":1}'))
      .toBe('c|s|4456|2026|e|m|254||assigned|{"a":1}')
  })
  it('a QR code carries the signature and the exact signed text', async () => {
    const e = { ...entry(5), d: '{"a":5}', sig: 'ab'.repeat(32) }
    const [code] = await encodeEntries([e], 4456)
    const c = new QrCollector(); const p = c.add(code)!
    const out = await c.entries(p.set)
    expect(out.entries[0]).toMatchObject({ d: '{"a":5}', sig: 'ab'.repeat(32), data: { a: 5 } })
  })
})

// A phone app has neither Web Crypto nor CompressionStream (2026-12-01).
describe('phone app and browser make and read the same codes', () => {
  const big = new TextEncoder().encode(JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ i, notes: 'Fast intake, éè 你好 ' + (i * 7919).toString(36) }))))
  it.each([['phone to browser', nativeZ, webZ], ['browser to phone', webZ, nativeZ], ['phone to phone', nativeZ, nativeZ]])('%s', async (_n, from, to) => {
    for (const b of [new Uint8Array([7]), big]) expect(Array.from(await to.inflateRaw(await from.deflateRaw(b)))).toEqual(Array.from(b))
  })
  it('a damaged, cut or endlessly expanding code is refused', async () => {
    const z = await nativeZ.deflateRaw(big)
    await expect(nativeZ.inflateRaw(z.subarray(0, z.length - 20))).rejects.toThrow()
    await expect(nativeZ.inflateRaw(new Uint8Array([255, 255, 255, 255]))).rejects.toThrow()
    await expect(nativeZ.inflateRaw(await webZ.deflateRaw(new Uint8Array(6_000_000)))).rejects.toThrow('too big')
  })
  it('the signature is the same, short and long keys alike (RFC 4231)', async () => {
    const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
    const msg = new TextEncoder().encode('what do ya want for nothing?')
    const jefe = new TextEncoder().encode('Jefe')
    expect(hex(await nativeHmac.hmacSha256(jefe, msg))).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843')
    for (const n of [1, 32, 64, 65, 131]) {
      const key = new Uint8Array(n).fill(0xaa)
      expect(hex(await nativeHmac.hmacSha256(key, big))).toBe(hex(await webHmac.hmacSha256(key, big)))
    }
  })
})
