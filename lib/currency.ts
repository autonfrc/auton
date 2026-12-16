// Currency inputs hold at most two decimal places. The database column is
// numeric(10,2), so anything finer would be rounded silently or rejected.

export function clampCurrencyInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, '')
  const firstDot = cleaned.indexOf('.')
  if (firstDot === -1) return cleaned
  const whole = cleaned.slice(0, firstDot)
  const fraction = cleaned.slice(firstDot + 1).replace(/\./g, '').slice(0, 2)
  return `${whole}.${fraction}`
}

export function formatCurrencyOnBlur(value: string): string {
  if (value.trim() === '') return ''
  const n = Number(value)
  return Number.isFinite(n) ? n.toFixed(2) : ''
}
