import { historyPaths, parentFromLabel, pageName, registerPageTitle } from '../backNav'

jest.mock('expo-router', () => ({ router: {}, useFocusEffect: () => {} }))

describe('historyPaths', () => {
  it('flattens nested stacks into paths, oldest first, dropping groups and index', () => {
    const state = {
      index: 2,
      routes: [
        { name: '(app)', state: { index: 1, routes: [
          { name: '(team)', state: { index: 1, routes: [{ name: 'home' }, { name: 'schedule' }] } },
          { name: 'project/[id]', params: { id: 'p1' } },
        ] } },
      ],
    }
    // the outer index is past the end; the walk clamps to what exists
    expect(historyPaths({ index: 0, routes: state.routes })).toEqual(['/home', '/schedule', '/project/p1'])
  })
  it('handles a settings section and an empty state', () => {
    expect(historyPaths({ index: 0, routes: [{ name: 'settings', state: { index: 1, routes: [{ name: 'index' }, { name: '[section]', params: { section: 'team' } }] } }] }))
      .toEqual(['/settings', '/settings/team'])
    expect(historyPaths(null)).toEqual([])
  })
  it('only counts routes up to the focused index', () => {
    expect(historyPaths({ index: 0, routes: [{ name: 'chat' }, { name: 'channel/[channelId]', params: { channelId: 'c' } }] })).toEqual(['/chat'])
  })
})

describe('labels', () => {
  it('maps old breadcrumb labels to parents', () => {
    expect(parentFromLabel('BUILD LOG')).toEqual({ label: 'Build Logs', href: '/build-log' })
    expect(parentFromLabel('TEAM')).toEqual({ label: 'Overview', href: '/home' })
    expect(parentFromLabel('Settings')).toEqual({ label: 'Settings', href: '/settings' })
    expect(parentFromLabel('nope')).toBeNull()
  })
  it('names top-level pages and registered titles', () => {
    expect(pageName('/home')).toBe('Overview')
    expect(pageName('/project/p1')).toBeNull()
    registerPageTitle('/project/p1', 'Drivetrain')
    expect(pageName('/project/p1')).toBe('Drivetrain')
  })
})
