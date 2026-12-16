// AUTON service worker: offline scouting, phase 1 (owner, 2026-11-24;
// docs/plans/offline-scouting.md section 1). Registered only on
// app.autonfrc.com (lib/offline/registerServiceWorker.ts).
//
// What it keeps, and nothing else:
//   - the HTML of the scouting pages (Scout, a scouting form, the Competition
//     hub): static exports rendered signed out, with no user data in them;
//   - the files those pages load from this origin: the hashed JS bundle, the
//     web fonts and icons.
// It never stores an API response: Supabase is another origin, and the worker
// only answers same-origin requests. The data a scout needs offline (form,
// schedule, own assignments) lives in IndexedDB (lib/offline/store.ts).
//
// No build step: at install it reads the scouting pages' own HTML to learn the
// current bundle and fonts. Every online visit to one of those pages refreshes
// it; when a deploy changes the bundle, every kept page is fetched again and
// files no kept page uses any more are deleted. Pages are network-first (a
// slow network falls back to the kept copy after 6 seconds); other pages,
// offline, get a short "Needs a connection" page with TRY AGAIN.

const SHELL = 'auton-shell-v1'
const STATIC = 'auton-static-v1'
const PAGES = ['/scout', '/scout/[matchKey]', '/competition']
const SLOW_MS = 6000

function pageKey(pathname) {
  const p = pathname.replace(/\/+$/, '') || '/'
  if (p === '/scout' || p === '/competition') return p
  if (/^\/scout\/[^/]+$/.test(p)) return '/scout/[matchKey]'
  return null
}

function isStatic(url) {
  return url.pathname.startsWith('/_expo/static/') || url.pathname.startsWith('/assets/')
    || /^\/(favicon[^/]*|apple-touch-icon\.png|icon\.svg|manifest\.webmanifest)$/.test(url.pathname)
}

function assetsIn(html) {
  const out = new Set()
  const re = /(?:src|href)="(\/(?:_expo\/static\/[^"]+|assets\/[^"]+\.woff2|favicon\.svg|favicon\.ico|manifest\.webmanifest))"/g
  let m
  while ((m = re.exec(html))) out.add(m[1])
  return out
}

function bundleOf(html) {
  const m = /src="(\/_expo\/static\/js\/web\/[^"]+\.js)"/.exec(html)
  return m ? m[1] : null
}

async function fetchPage(key) {
  const res = await fetch(encodeURI(key), { cache: 'no-store', credentials: 'same-origin' })
  if (!res.ok || !(res.headers.get('content-type') || '').includes('text/html')) throw new Error('page ' + res.status)
  return res
}

async function keepAssets(htmlList) {
  const cache = await caches.open(STATIC)
  const want = new Set()
  for (const html of htmlList) for (const a of assetsIn(html)) want.add(a)
  for (const a of want) {
    if (await cache.match(a)) continue
    try { const r = await fetch(a, { credentials: 'same-origin' }); if (r.ok) await cache.put(a, r) } catch (_) { /* next visit */ }
  }
  return want
}

// Fetches every scouting page again, keeps their files, deletes unused files.
async function refreshAll() {
  const shell = await caches.open(SHELL)
  const htmlList = []
  for (const key of PAGES) {
    try {
      const res = await fetchPage(key)
      htmlList.push(await res.clone().text())
      await shell.put(key, res)
    } catch (_) {
      const kept = await shell.match(key)
      if (kept) htmlList.push(await kept.text())
    }
  }
  const want = await keepAssets(htmlList)
  const cache = await caches.open(STATIC)
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname
    if (!want.has(path) && (path.startsWith('/_expo/static/') || path.startsWith('/assets/'))) await cache.delete(req)
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(refreshAll().then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('auton-') && name !== SHELL && name !== STATIC) await caches.delete(name)
    await self.clients.claim()
  })())
})

let refreshing = null
// The kept copy keeps the page's own response headers (CSP, frame-ancestors,
// nosniff from vercel.json), so a page served offline is protected the same way.
async function afterOnlinePage(key, html, headers) {
  const shell = await caches.open(SHELL)
  const kept = await shell.match(key)
  const keptBundle = kept ? bundleOf(await kept.text()) : null
  await shell.put(key, new Response(html, { headers }))
  if (keptBundle && keptBundle === bundleOf(html)) { await keepAssets([html]); return }
  // A deploy changed the bundle: refresh every kept page once.
  if (!refreshing) refreshing = refreshAll().finally(() => { refreshing = null })
  await refreshing
}

async function navigate(event) {
  const url = new URL(event.request.url)
  const key = pageKey(url.pathname)
  const network = fetch(event.request)
  if (!key) {
    try { return await network } catch (_) { return offlinePage() }
  }
  const kept = caches.open(SHELL).then((c) => c.match(key))
  const slow = new Promise((resolve) => setTimeout(() => resolve('slow'), SLOW_MS))
  try {
    const first = await Promise.race([network, slow])
    if (first === 'slow') {
      const k = await kept
      if (k) { event.waitUntil(network.then((res) => res.ok ? res.clone().text().then((h) => afterOnlinePage(key, h, res.headers)) : null).catch(() => {})); return k }
    }
    const res = first === 'slow' ? await network : first
    if (res.ok && (res.headers.get('content-type') || '').includes('text/html')) {
      event.waitUntil(res.clone().text().then((h) => afterOnlinePage(key, h, res.headers)).catch(() => {}))
    }
    return res
  } catch (_) {
    const k = await kept
    return k || offlinePage()
  }
}

async function fromStatic(request) {
  const cache = await caches.open(STATIC)
  const path = new URL(request.url).pathname
  const hit = await cache.match(path)
  if (hit) return hit
  const res = await fetch(request)
  if (res.ok && (path.startsWith('/_expo/static/') || path.startsWith('/assets/'))) await cache.put(path, res.clone())
  return res
}

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return // Supabase, Turnstile, everything else: untouched
  if (req.mode === 'navigate') { event.respondWith(navigate(event)); return }
  if (isStatic(url)) event.respondWith(fromStatic(req))
})

function offlinePage() {
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<title>Needs a Connection · AUTON</title><style>body{margin:0;background:#0C0D0F;color:#E3E5E6;font-family:system-ui,-apple-system,Segoe UI,sans-serif;'
    + 'display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}main{max-width:420px}'
    + 'h1{font-size:22px;margin:0 0 8px}p{color:#9A9EA3;line-height:1.5;margin:0 0 20px}a{display:inline-block;color:#E3E5E6;border:1px solid #44484C;'
    + 'background:#1E2123;border-radius:4px;padding:12px 16px;text-decoration:none;font-weight:600;letter-spacing:.5px;font-size:13px}</style></head>'
    + '<body><main><h1>This page needs a connection</h1><p>You’re offline. Scouting still works: entries save on this phone and upload when you reconnect.</p>'
    + '<a href="/scout">OPEN SCOUTING</a> <a href="">TRY AGAIN</a></main></body></html>'
  return new Response(html, { status: 200, headers: {
    'Content-Type': 'text/html; charset=utf-8',
    // No scripts at all on this page; never framed.
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  } })
}
