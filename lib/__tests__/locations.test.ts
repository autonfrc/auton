// Locations (migration 204): the preselect, the breakdown grouping, names and order.
import { cleanLocationName, defaultLocationId, groupByLocation, moveLocation, NO_LOCATION, sortLocations, locationErrorText } from '../locations'
jest.mock('../supabase', () => ({ supabase: {} }))

const L = (id: string, sort = 0, name = id) => ({ id, sort, name, archived_at: null })

describe('defaultLocationId', () => {
  it('is null with no locations (no picker, no location)', () => {
    expect(defaultLocationId([], 'x')).toBeNull()
  })
  it('chooses the only location', () => {
    expect(defaultLocationId([L('a')], null)).toBe('a')
  })
  it('keeps the last used one while it is still in use', () => {
    expect(defaultLocationId([L('a'), L('b')], 'b')).toBe('b')
  })
  it('falls back to the first when the last used one was archived', () => {
    expect(defaultLocationId([L('a'), L('b')], 'gone')).toBe('a')
  })
})

describe('groupByLocation', () => {
  it('groups by the name at sign-in; none goes under No location', () => {
    const g = groupByLocation([{ location_name: 'Shop' }, { location_name: null }, { location_name: 'Shop' }, { location_name: '  ' }, {}])
    expect([...g.keys()]).toEqual(['Shop', NO_LOCATION])
    expect(g.get('Shop')!.length).toBe(2)
    expect(g.get(NO_LOCATION)!.length).toBe(3)
  })
})

describe('names and order', () => {
  it('trims and collapses spaces, refuses blank and over 60', () => {
    expect(cleanLocationName('  Main   shop ')).toBe('Main shop')
    expect(cleanLocationName('   ')).toBeNull()
    expect(cleanLocationName('x'.repeat(61))).toBeNull()
    expect(cleanLocationName('x'.repeat(60))).toBe('x'.repeat(60))
  })
  it('sorts by order, then name', () => {
    expect(sortLocations([L('b', 1), L('c', 0), L('a', 1)]).map((l) => l.id)).toEqual(['c', 'a', 'b'])
  })
  it('moves one up or down and renumbers', () => {
    const list = [L('a', 0), L('b', 1), L('c', 2)]
    expect(moveLocation(list, 'c', -1).map((l) => `${l.id}${l.sort}`)).toEqual(['a0', 'c1', 'b2'])
    expect(moveLocation(list, 'a', -1)).toBe(list)
    expect(moveLocation(list, 'c', 1)).toBe(list)
  })
  it('explains the server refusals', () => {
    expect(locationErrorText('location_required')).toBe('Pick a location.')
    expect(locationErrorText('bad_location')).toMatch(/no longer in use/)
    expect(locationErrorText('other')).toBeNull()
  })
})
