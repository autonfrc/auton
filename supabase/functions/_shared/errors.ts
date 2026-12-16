// What a client sees when a database call fails (security audit L4,
// 2026-11-08). Only messages the database raises ON PURPOSE for people to read
// pass through: the keyword filter's "Content not allowed: <category>" (which
// lib/contentFilter.ts maps to a notice) and AUTON_* messages. Anything else
// (constraint names, column names, SQL details) becomes the fallback, and only
// the error code is logged.
const PASS_THROUGH = [/^Content not allowed:/, /^AUTON_[A-Z_]+:/]

export function clientError(
  err: { message?: string; code?: string } | null | undefined,
  fallback: string,
  where: string,
): string {
  const message = err?.message ?? ''
  if (PASS_THROUGH.some((re) => re.test(message))) return message
  console.error(`${where} failed:`, err?.code ?? 'unknown')
  return fallback
}
