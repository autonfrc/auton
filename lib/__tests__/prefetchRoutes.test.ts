// Background loading of screen code (lib/prefetchRoutes.ts; owner's iPhone
// report, 2026-12-15: an empty frame on the first visit to each tab).
jest.mock('expo-router/build/Route', () => ({ useRouteNode: () => null }))
import { routeLoaders, runLoaders } from '../prefetchRoutes'

describe('prefetchRoutes', () => {
  it('collects every route and layout below the node, not the node itself', () => {
    const calls: string[] = []
    const n = (name: string, type: string, children: unknown[] = []) => ({ type, children, loadRoute: () => { calls.push(name) } })
    const tree = n('(app)', 'layout', [
      n('home', 'route'),
      n('(team)', 'layout', [n('roster', 'route'), n('hours', 'route')]),
      { type: 'api', children: [], loadRoute: () => { calls.push('api') } },
      { type: 'route', children: [] }, // no loader: skipped
    ])
    const loaders = routeLoaders(tree as never)
    expect(loaders).toHaveLength(4)
    loaders.forEach((l) => l())
    expect(calls.sort()).toEqual(['(team)', 'home', 'hours', 'roster'])
    expect(routeLoaders(null)).toEqual([])
  })

  it('runs every loader, ignores failures, and stops when cancelled', async () => {
    const ran: number[] = []
    const loaders = [0, 1, 2, 3, 4, 5].map((i) => () => {
      ran.push(i)
      if (i === 1) throw new Error('chunk failed')
      if (i === 2) return Promise.reject(new Error('network'))
      return Promise.resolve()
    })
    await runLoaders(loaders, 2, 0)
    expect(ran).toEqual([0, 1, 2, 3, 4, 5])
    const ran2: number[] = []
    let stop = false
    await runLoaders([0, 1, 2, 3].map((i) => () => { ran2.push(i); stop = true }), 2, 0, () => stop)
    expect(ran2).toEqual([0, 1])
  })
})
