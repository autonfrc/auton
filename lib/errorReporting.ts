import { Platform } from 'react-native'

// Privacy-safe error reports (owner, 2026-11-24; migration 181, function
// client-errors). Web only. When the app hits an uncaught error it sends a
// short, anonymous report: the error type and message (scrubbed here and again
// on the server), the stack, the page's path (the server turns it into a route
// pattern such as /meeting/[id]), the build and the browser and OS family.
// It never sends a session, user id, team number, anything typed, cookies or
// storage: the request carries only the public anon key, like a signed-out
// visitor. At most 10 error reports and 8 measurements (reportEvent) per page
// load, each distinct one once.

const URL_ = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/client-errors`
const KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? ''
const MAX_PER_LOAD = 10
const MAX_EVENTS_PER_LOAD = 8
let sent = 0
let events = 0
const seen = new Set<string>()
let installed = false

/** A light first pass; the server's scrub (_shared/clientErrors.ts) is the authority. */
export function scrubMessage(m: string): string {
  return m
    .replace(/\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g, '<email>')
    .replace(/\bhttps?:\/\/[^\s"'<>)]+/gi, '<url>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<token>')
    .replace(/\b\d{3,}\b/g, '<n>')
    .slice(0, 300)
}

export function browserFamily(ua: string): { browser: string; os: string } {
  const v = (re: RegExp) => (ua.match(re) || [])[1]
  const browser = /Edg\//.test(ua) ? `Edge ${v(/Edg\/(\d+)/) ?? ''}`
    : /CriOS\//.test(ua) ? `Chrome iOS ${v(/CriOS\/(\d+)/) ?? ''}`
    : /Firefox\//.test(ua) ? `Firefox ${v(/Firefox\/(\d+)/) ?? ''}`
    : /Chrome\//.test(ua) ? `Chrome ${v(/Chrome\/(\d+)/) ?? ''}`
    : /Safari\//.test(ua) ? `Safari ${v(/Version\/(\d+)/) ?? ''}`
    : 'Other'
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /CrOS/.test(ua) ? 'ChromeOS'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Other'
  return { browser: browser.trim(), os }
}

function build(): string {
  const s = document.querySelector('script[src*="/entry-"]') as HTMLScriptElement | null
  return (s?.src.match(/entry-([0-9a-f]{8})/) || [])[1] ?? ''
}

export function reportError(err: unknown, source?: string): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || sent >= MAX_PER_LOAD) return
  const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : 'Non-error thrown')
  const stack = String(e.stack ?? '')
  // Errors from other scripts (extensions, other origins) carry none of our frames.
  if (!stack.includes('/_expo/static/js/') && source && !source.startsWith(window.location.origin)) return
  const message = scrubMessage(String(e.message ?? ''))
  const key = `${e.name}|${message}`
  if (seen.has(key)) return
  seen.add(key); sent++
  post(e.name || 'Error', message, stack.slice(0, 4000))
}

function post(type: string, message: string, frames: string): void {
  const { browser, os } = browserFamily(navigator.userAgent)
  const body = JSON.stringify({ type, message, frames, route: window.location.pathname, build: build(), browser, os })
  try {
    fetch(URL_, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', apikey: KEY }, body }).catch(() => {})
  } catch { /* never let reporting throw */ }
}

/**
 * A measurement, not an error (owner, 2026-11-24): e.g. how long the sign-in
 * captcha took ('Captcha', 'token in 2-5s'). Fixed, coarse wording only, never
 * anything a person typed. Same channel, limits and scrubbing as errors; each
 * distinct type + message + page is sent once per page load and counted on
 * one row server-side.
 */
export function reportEvent(type: string, message: string): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || events >= MAX_EVENTS_PER_LOAD) return
  const msg = scrubMessage(message)
  const key = `event|${type}|${msg}|${window.location.pathname}`
  if (seen.has(key)) return
  seen.add(key); events++
  post(type, msg, '')
}

/** Once, from the root layout. */
export function installErrorReporting(): void {
  if (installed || Platform.OS !== 'web' || typeof window === 'undefined') return
  installed = true
  window.addEventListener('error', (ev) => reportError(ev.error ?? ev.message, ev.filename))
  window.addEventListener('unhandledrejection', (ev) => reportError(ev.reason))
}
