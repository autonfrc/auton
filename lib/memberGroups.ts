// Groups for the shared member picker (owner, 2026-11-20): people listed under
// every sub-team they belong to (so "Select all" selects that whole sub-team),
// sub-teams in the team's order (General first, then by name), and everyone in
// no sub-team at the end. Pure, so it is unit-tested.

export type PickPerson = { id: string; name: string; tag?: string }
export type SubTeamLite = { id: string; name: string; is_general?: boolean | null }
export type PickGroup = { id: string; name: string; people: PickPerson[] }

export const NO_SUB_TEAM = '__none__'

export function groupPeople(
  people: PickPerson[],
  subTeams: SubTeamLite[],
  memberships: { sub_team_id: string; user_id: string }[],
  query = '',
): PickGroup[] {
  const q = query.trim().toLowerCase()
  const shown = people
    .filter((p) => !q || p.name.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name))
  const ids = new Set(shown.map((p) => p.id))
  const byId = new Map(shown.map((p) => [p.id, p]))
  const order = [...subTeams].sort((a, b) => (Number(!!b.is_general) - Number(!!a.is_general)) || a.name.localeCompare(b.name))
  const grouped = new Set<string>()
  const groups: PickGroup[] = []
  for (const st of order) {
    const inIt = new Set(memberships.filter((m) => m.sub_team_id === st.id && ids.has(m.user_id)).map((m) => m.user_id))
    if (!inIt.size) continue
    inIt.forEach((u) => grouped.add(u))
    groups.push({ id: st.id, name: st.name, people: shown.filter((p) => inIt.has(p.id)) })
  }
  const rest = shown.filter((p) => !grouped.has(p.id))
  if (rest.length) groups.push({ id: NO_SUB_TEAM, name: groups.length ? 'Not in a sub-team' : 'Everyone', people: rest })
  return groups.map((g) => ({ ...g, people: g.people.map((p) => byId.get(p.id)!) }))
}

/** "Select all" on a group: selects every person in it who isn't already added,
 *  or clears them when they are all selected already. */
export function toggleGroup(selected: string[], group: PickGroup, added: Set<string>): string[] {
  const open = group.people.map((p) => p.id).filter((id) => !added.has(id))
  const all = open.length > 0 && open.every((id) => selected.includes(id))
  return all ? selected.filter((id) => !open.includes(id)) : Array.from(new Set([...selected, ...open]))
}

export function groupAllSelected(selected: string[], group: PickGroup, added: Set<string>): boolean {
  const open = group.people.filter((p) => !added.has(p.id))
  return open.length > 0 && open.every((p) => selected.includes(p.id))
}
