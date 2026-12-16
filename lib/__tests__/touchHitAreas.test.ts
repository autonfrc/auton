import { computePads, wantedPad, type Box, type Pad } from '../touchHitAreas'

const box = (left: number, top: number, w: number, h: number): Box => ({ left, top, right: left + w, bottom: top + h })
const grown = (b: Box, p: Pad): Box => ({ left: b.left - p.l, top: b.top - p.t, right: b.right + p.r, bottom: b.bottom + p.b })
const overlap = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const none = () => false

describe('touch tap areas', () => {
  it('grows a lone 32px chip to 44px', () => {
    const b = box(100, 100, 80, 32)
    const [p] = computePads([b], [true], none)
    expect(p).toEqual({ t: 6, r: 0, b: 6, l: 0 })
    expect(wantedPad(box(0, 0, 32, 32))).toEqual({ t: 6, r: 6, b: 6, l: 6 })
  })

  it('leaves anything 44px or larger alone', () => {
    const [p] = computePads([box(0, 0, 120, 44)], [true], none)
    expect(p).toEqual({ t: 0, r: 0, b: 0, l: 0 })
  })

  it('splits a narrow gap between two growing chips, never overlapping', () => {
    // Two 32px-square buttons 8px apart both grow sideways: 4px each.
    const poll = box(100, 100, 32, 32)
    const send = box(140, 100, 32, 32)
    const [pp, ps] = computePads([poll, send], [true, true], none)
    expect(pp!.r).toBe(4)
    expect(ps!.l).toBe(4)
    expect(ps!.t).toBe(6)
    expect(overlap(grown(poll, pp!), grown(send, ps!))).toBe(false)
  })

  it('takes the whole gap when the neighbour is wide enough not to grow sideways', () => {
    // + POLL (64px wide) and send (32px square), 8px apart.
    const poll = box(100, 100, 64, 32)
    const send = box(172, 100, 32, 32)
    const [pp, ps] = computePads([poll, send], [true, true], none)
    expect(ps!.l).toBe(6)
    expect(overlap(grown(poll, pp!), grown(send, ps!))).toBe(false)
  })

  it('stacked chip rows 8px apart reach 4px each way between the rows', () => {
    const a = box(0, 0, 80, 32)
    const b = box(0, 40, 80, 32)
    const [pa, pb] = computePads([a, b], [true, true], none)
    expect(pa!.b).toBe(4)
    expect(pb!.t).toBe(4)
    expect(pa!.t).toBe(6)
    expect(overlap(grown(a, pa!), grown(b, pb!))).toBe(false)
  })

  it('may use the whole gap next to something that does not grow', () => {
    const chip = box(0, 0, 80, 32)
    const row = box(0, 36, 300, 60) // a 60px tall row 4px below
    const [pc] = computePads([chip, row], [true, false], none)
    expect(pc!.b).toBe(4)
    expect(overlap(grown(chip, pc!), row)).toBe(false)
  })

  it('handles diagonal neighbours', () => {
    const a = box(0, 0, 32, 32)
    const b = box(36, 36, 32, 32)
    const [pa, pb] = computePads([a, b], [true, true], none)
    expect(overlap(grown(a, pa!), grown(b, pb!))).toBe(false)
  })

  it('ignores a chip inside a tappable row', () => {
    const row = box(0, 0, 300, 60)
    const chip = box(200, 14, 60, 32)
    const [, pc] = computePads([row, chip], [false, true], (i, j) => (i === 0 && j === 1) || (i === 1 && j === 0))
    expect(pc).toEqual({ t: 6, r: 0, b: 6, l: 0 })
  })

  it('never overlaps across a random grid of chips', () => {
    let seed = 7
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    for (let run = 0; run < 50; run++) {
      const boxes: Box[] = []
      let x = 0, y = 0, rowH = 0
      for (let k = 0; k < 12; k++) {
        const w = 24 + Math.floor(rnd() * 60)
        const h = 24 + Math.floor(rnd() * 20)
        if (x + w > 300) { x = Math.floor(rnd() * 20); y += rowH + Math.floor(rnd() * 14); rowH = 0 }
        boxes.push(box(x, y + Math.floor(rnd() * 6), w, h))
        rowH = Math.max(rowH, h + 6)
        x += w + 1 + Math.floor(rnd() * 14)
      }
      const pads = computePads(boxes, boxes.map(() => true), none)
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++)
          expect(overlap(grown(boxes[i], pads[i]!), grown(boxes[j], pads[j]!))).toBe(false)
    }
  })
})
