/** @jest-environment jsdom */
// Pick Board's touch drag (lib/holdDrag.ts; owner's iPhone report, 2026-12-15):
// a hold of HOLD_MS without moving picks the card up; moving first is a scroll.
import { attachHoldDrag, HOLD_MS, movedTooFar, SLOP_PX } from '../holdDrag'

function pointer(type: string, x: number, y: number, pointerType = 'touch') {
  const e = new Event(type, { bubbles: true }) as Event & Record<string, unknown>
  Object.assign(e, { pointerType, isPrimary: true, clientX: x, clientY: y })
  return e
}
function touch(type: string, x: number, y: number) {
  const e = new Event(type, { bubbles: true, cancelable: true }) as Event & Record<string, unknown>
  const t = [{ clientX: x, clientY: y }]
  Object.assign(e, { touches: type === 'touchmove' ? t : [], changedTouches: t })
  return e
}

describe('holdDrag', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('starts after about 300 ms', () => {
    expect(HOLD_MS).toBe(300)
    expect(movedTooFar(SLOP_PX, 0)).toBe(false)
    expect(movedTooFar(SLOP_PX + 1, 0)).toBe(true)
  })

  it('a held touch starts a drag, moves, drops, and swallows the click after it', () => {
    const el = document.createElement('div'); document.body.appendChild(el)
    const h = { onStart: jest.fn(), onMove: jest.fn(), onEnd: jest.fn() }
    const off = attachHoldDrag(el, () => h)
    el.dispatchEvent(pointer('pointerdown', 10, 10))
    jest.advanceTimersByTime(HOLD_MS - 1)
    expect(h.onStart).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1)
    expect(h.onStart).toHaveBeenCalledTimes(1)
    const mv = touch('touchmove', 20, 80)
    el.dispatchEvent(mv)
    expect(mv.defaultPrevented).toBe(true) // the page does not scroll while dragging
    expect(h.onMove).toHaveBeenCalledWith(20, 80)
    el.dispatchEvent(touch('touchend', 20, 90))
    expect(h.onEnd).toHaveBeenCalledWith(20, 90)
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    el.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(true)
    off()
  })

  it('moving before the hold ends is a scroll: nothing starts and touchmove is left alone', () => {
    const el = document.createElement('div'); document.body.appendChild(el)
    const h = { onStart: jest.fn(), onMove: jest.fn(), onEnd: jest.fn() }
    const off = attachHoldDrag(el, () => h)
    el.dispatchEvent(pointer('pointerdown', 10, 10))
    el.dispatchEvent(pointer('pointermove', 10, 10 + SLOP_PX + 5))
    jest.advanceTimersByTime(HOLD_MS * 2)
    const mv = touch('touchmove', 10, 40)
    el.dispatchEvent(mv)
    expect(h.onStart).not.toHaveBeenCalled()
    expect(mv.defaultPrevented).toBe(false)
    off()
  })

  it('a mouse press never starts a touch drag (mouse keeps the browser drag-and-drop)', () => {
    const el = document.createElement('div'); document.body.appendChild(el)
    const h = { onStart: jest.fn(), onMove: jest.fn(), onEnd: jest.fn() }
    const off = attachHoldDrag(el, () => h)
    el.dispatchEvent(pointer('pointerdown', 10, 10, 'mouse'))
    jest.advanceTimersByTime(HOLD_MS * 2)
    expect(h.onStart).not.toHaveBeenCalled()
    off()
  })

  it('a cancelled touch ends the drag without a drop target', () => {
    const el = document.createElement('div'); document.body.appendChild(el)
    const h = { onStart: jest.fn(), onMove: jest.fn(), onEnd: jest.fn() }
    const off = attachHoldDrag(el, () => h)
    el.dispatchEvent(pointer('pointerdown', 10, 10))
    jest.advanceTimersByTime(HOLD_MS)
    el.dispatchEvent(touch('touchcancel', 10, 10))
    expect(h.onEnd).toHaveBeenCalledWith(null, null)
    off()
  })
})
