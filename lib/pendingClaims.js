// Ops report safety net (owner, 2026-11-19): every team claim pending more than
// 12 hours is listed by team number and age only, so a claim whose review email
// never went out (for example, the claimer never entered the email code) can
// never leave a team waiting unnoticed. Plain CommonJS so scripts/ops-report.mjs
// (Node) and Jest can both load it.

/** rows: [{ team: number, hours: number }] from the ops report query. */
function pendingClaimLines(rows) {
  const list = (rows || [])
    .filter((r) => r && Number.isFinite(Number(r.team)) && Number(r.hours) > 12)
    .sort((a, b) => Number(b.hours) - Number(a.hours))
  if (list.length === 0) return []
  return list.map((r) => {
    const h = Math.floor(Number(r.hours))
    const age = h >= 48 ? `${Math.floor(h / 24)} d ${h % 24} h` : `${h} h`
    return `claim pending over 12 h: team ${Number(r.team)}, ${age}`
  })
}

/** Unconfirmed sign-ups whose code email bounced or was delayed (owner,
 *  2026-11-19). rows: [{ label: 'team 1234' | 'member sign-up', status, hours }].
 *  Team number or "member sign-up" and age only: never an address. */
function deliveryLines(rows) {
  return (rows || [])
    .filter((r) => r && (r.status === 'bounced' || r.status === 'delayed'))
    .sort((a, b) => Number(b.hours) - Number(a.hours))
    .map((r) => {
      const label = /^team \d+$/.test(String(r.label)) ? String(r.label) : 'member sign-up'
      const h = Math.floor(Number(r.hours) || 0)
      return `sign-up code email ${r.status === 'bounced' ? 'bounced' : 'delayed'}, not confirmed: ${label}, ${h >= 48 ? `${Math.floor(h / 24)} d ${h % 24} h` : `${h} h`}`
    })
}

module.exports = { pendingClaimLines, deliveryLines }
