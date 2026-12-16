// Identical notifications (same kind, same text, same destination: e.g. the
// same task's "due soon" sent more than once) show as ONE row with a count
// (owner, 2026-11-19). The newest copy leads; the row is unread while any copy
// is; marking it read marks every copy (`ids`).
export type Groupable = {
  id: string
  kind: string
  title: string
  detail: string
  route: string | null
  createdAt: string
  readAt: string | null
}

export function groupIdentical<T extends Groupable>(items: T[]): (T & { count: number; ids: string[] })[] {
  const out: (T & { count: number; ids: string[] })[] = []
  const byKey = new Map<string, T & { count: number; ids: string[] }>()
  // Newest first, so the first copy seen of each group is the one shown.
  const sorted = [...items].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  for (const it of sorted) {
    // Synthetic reminders are never grouped (each is its own meeting).
    const key = it.kind === 'meeting_soon' ? `id:${it.id}` : `${it.kind}|${it.title}|${it.detail}|${it.route ?? ''}`
    const g = byKey.get(key)
    if (g) {
      g.count += 1
      g.ids.push(it.id)
      if (it.readAt === null) g.readAt = null
      continue
    }
    const row = { ...it, count: 1, ids: [it.id] }
    byKey.set(key, row)
    out.push(row)
  }
  return out
}
