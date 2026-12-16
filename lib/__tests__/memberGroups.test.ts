import { groupPeople, toggleGroup, groupAllSelected, NO_SUB_TEAM } from '../memberGroups'

const people = [{ id: 'a', name: 'Ava' }, { id: 'b', name: 'Ben' }, { id: 'c', name: 'Cal' }, { id: 'd', name: 'Dee' }]
const subTeams = [{ id: 'p', name: 'Programming' }, { id: 'g', name: 'General', is_general: true }, { id: 'b2', name: 'Build' }]
const mem = [{ sub_team_id: 'p', user_id: 'a' }, { sub_team_id: 'b2', user_id: 'a' }, { sub_team_id: 'b2', user_id: 'b' }, { sub_team_id: 'g', user_id: 'c' }]

describe('groupPeople', () => {
  it('lists people under every sub-team they are in, General first, then by name, the rest last', () => {
    const g = groupPeople(people, subTeams, mem)
    expect(g.map((x) => [x.name, x.people.map((p) => p.id)])).toEqual([
      ['General', ['c']], ['Build', ['a', 'b']], ['Programming', ['a']], ['Not in a sub-team', ['d']],
    ])
  })
  it('filters by name and drops empty groups', () => {
    const g = groupPeople(people, subTeams, mem, 'be')
    expect(g.map((x) => x.name)).toEqual(['Build'])
  })
  it('calls the only group "Everyone" when the team has no sub-team members', () => {
    expect(groupPeople(people, [], [])[0]).toMatchObject({ id: NO_SUB_TEAM, name: 'Everyone' })
  })
})

describe('select all per group', () => {
  const build = groupPeople(people, subTeams, mem).find((g) => g.name === 'Build')!
  it('selects everyone not already added, then clears them', () => {
    const added = new Set(['b'])
    const on = toggleGroup(['d'], build, added)
    expect(on.sort()).toEqual(['a', 'd'])
    expect(groupAllSelected(on, build, added)).toBe(true)
    expect(toggleGroup(on, build, added)).toEqual(['d'])
  })
  it('is never "all selected" when everyone in the group is already added', () => {
    expect(groupAllSelected([], build, new Set(['a', 'b']))).toBe(false)
  })
})
