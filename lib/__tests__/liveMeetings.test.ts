// Team-scoped realtime (migration 168). lib/realtimeTopics.ts opens one
// PRIVATE channel per topic and shares it; lib/useMeetings.ts useLiveMeetings
// listens on team:<n> and reloads Home / Schedule on a meeting change.
import React from 'react'
import TestRenderer, { act } from 'react-test-renderer'

type Handler = (msg: { payload: unknown }) => void
type Opened = { topic: string; opts: { config?: { private?: boolean } }; bindings: { type: string; filter: Record<string, unknown>; handler: Handler }[]; removed: boolean }
const opened: Opened[] = []
jest.mock('../supabase', () => ({
  supabase: {
    channel: (topic: string, opts: Opened['opts']) => {
      const rec: Opened = { topic, opts, bindings: [], removed: false }
      opened.push(rec)
      const ch = {
        on: (type: string, filter: Record<string, unknown>, handler: Handler) => { rec.bindings.push({ type, filter, handler }); return ch },
        subscribe: () => ch,
        __rec: rec,
      }
      return ch
    },
    removeChannel: async (ch: { __rec: Opened }) => { ch.__rec.removed = true; return 'ok' },
  },
}))

// useMeetings remembers data through lib/pageState.ts (auth and team
// contexts); this test only covers the realtime part.
jest.mock('../pageState', () => ({}))

import { subscribeTopic } from '../realtimeTopics'
import { useLiveMeetings } from '../useMeetings'

function Probe({ reload, known, team = 999999 }: { reload: () => void; known?: string[]; team?: number | null }) {
  useLiveMeetings(team, reload, known ? (id) => known.includes(id) : undefined)
  return null
}
const live = () => opened.filter(o => !o.removed)
const send = (topic: string, payload: unknown) => {
  for (const o of live().filter(o => o.topic === topic)) for (const b of o.bindings) b.handler({ payload })
}

beforeEach(() => { opened.length = 0; jest.useFakeTimers() })
afterEach(() => { jest.runOnlyPendingTimers(); jest.useRealTimers() })

function mount(el: React.ReactElement) {
  let r: TestRenderer.ReactTestRenderer
  act(() => { r = TestRenderer.create(el) })
  return r!
}

test('joins only its own team\'s topic, as a private channel, for broadcast "change"', () => {
  mount(React.createElement(Probe, { reload: jest.fn() }))
  expect(live().map(o => o.topic)).toEqual(['team:999999'])
  expect(live()[0].opts.config?.private).toBe(true)
  expect(live()[0].bindings.map(b => [b.type, b.filter])).toEqual([['broadcast', { event: 'change' }]])
})

test('no team, no subscription', () => {
  mount(React.createElement(Probe, { reload: jest.fn(), team: null }))
  expect(opened).toHaveLength(0)
})

// Each test uses its own team: a topic the previous test left is still closing,
// and a new subscriber waits for that close (as the app does).
test('create, edit, start and end reload once (debounced)', () => {
  const reload = jest.fn()
  mount(React.createElement(Probe, { reload, team: 1001 }))
  act(() => {
    send('team:1001', { table: 'meetings', op: 'INSERT', id: 'm1' })
    send('team:1001', { table: 'meetings', op: 'UPDATE', id: 'm1' })
  })
  act(() => { jest.advanceTimersByTime(300) })
  expect(reload).toHaveBeenCalledTimes(1)
})

test('deleting a meeting the screen shows reloads; one it does not show costs nothing', () => {
  const reload = jest.fn()
  mount(React.createElement(Probe, { reload, known: ['shown'], team: 1002 }))
  act(() => { send('team:1002', { table: 'meetings', op: 'DELETE', id: 'not-shown' }) })
  act(() => { jest.advanceTimersByTime(300) })
  expect(reload).not.toHaveBeenCalled()
  act(() => { send('team:1002', { table: 'meetings', op: 'DELETE', id: 'shown' }) })
  act(() => { jest.advanceTimersByTime(300) })
  expect(reload).toHaveBeenCalledTimes(1)
})

test('other tables on the team topic and malformed payloads are ignored', () => {
  const reload = jest.fn()
  mount(React.createElement(Probe, { reload, team: 1003 }))
  act(() => {
    send('team:1003', { table: 'announcements', op: 'INSERT', id: 'a1' })
    send('team:1003', { op: 'INSERT', id: 'x' })
    send('team:1003', null)
  })
  act(() => { jest.advanceTimersByTime(300) })
  expect(reload).not.toHaveBeenCalled()
})

test('screens share one channel per topic; it closes after the last one leaves', () => {
  const a = jest.fn(); const b = jest.fn()
  const offA = subscribeTopic('team:1', a)
  const offB = subscribeTopic('team:1', b)
  expect(opened.filter(o => o.topic === 'team:1')).toHaveLength(1)
  send('team:1', { table: 'meetings', op: 'INSERT', id: 'm' })
  expect(a).toHaveBeenCalledTimes(1); expect(b).toHaveBeenCalledTimes(1)
  offA()
  act(() => { jest.advanceTimersByTime(10_000) })
  expect(opened[0].removed).toBe(false)
  offB()
  // A quick return within the grace period reuses the channel.
  const offC = subscribeTopic('team:1', jest.fn())
  act(() => { jest.advanceTimersByTime(10_000) })
  expect(opened.filter(o => o.topic === 'team:1')).toHaveLength(1)
  expect(opened[0].removed).toBe(false)
  offC()
  act(() => { jest.advanceTimersByTime(10_000) })
  expect(opened[0].removed).toBe(true)
})

test('a subscriber that arrives while the topic is closing waits, then gets its own channel', async () => {
  const off = subscribeTopic('team:3', jest.fn())
  off()
  act(() => { jest.advanceTimersByTime(5_000) })   // the close starts
  const fn = jest.fn()
  const off2 = subscribeTopic('team:3', fn)
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
  const chans = opened.filter(o => o.topic === 'team:3')
  expect(chans).toHaveLength(2)
  expect(chans[0].removed).toBe(true)
  send('team:3', { table: 'meetings', op: 'INSERT', id: 'm' })
  expect(fn).toHaveBeenCalledTimes(1)
  off2()
})

test('a handler that throws does not stop the others', () => {
  const good = jest.fn()
  const off1 = subscribeTopic('team:2', () => { throw new Error('boom') })
  const off2 = subscribeTopic('team:2', good)
  send('team:2', { table: 'meetings', op: 'INSERT', id: 'm' })
  expect(good).toHaveBeenCalledTimes(1)
  off1(); off2()
})
