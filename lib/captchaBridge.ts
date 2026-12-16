// The native captcha (native item 2, 2026-11-26): Turnstile runs in a locked-down
// WebView (components/ui/CaptchaWebView.native.tsx) because it needs a browser.
// This file is the pure part, kept free of React Native so Jest can test it:
// the page the WebView shows, the check on every message it sends back, and the
// rule for which top-level loads the WebView may make.
//
// Lockdown, in short:
// - The page is inline HTML given the origin CAPTCHA_ORIGIN (react-native-webview
//   `baseUrl`), so Turnstile sees an allowed hostname. Nothing is fetched from our
//   own servers; the only network access is Turnstile's script and iframe.
// - The page's own CSP allows scripts and frames from challenges.cloudflare.com only.
// - Top-level navigation is refused except the initial document and about:blank /
//   about:srcdoc; a sub-frame may load only Turnstile (isAllowedCaptchaNavigation).
//   The WebView's originWhitelist is '*' on purpose: react-native-webview hands any
//   URL that fails originWhitelist to Linking.openURL (the phone's browser or another
//   app) without asking us, so every URL must reach this check, which refuses with no
//   hand-off. No new windows, no file access.
// - Native exposes nothing to the page. The page's only way out is
//   window.ReactNativeWebView.postMessage, and native accepts only the five
//   message shapes below, each carrying a per-instance random nonce. Android puts
//   that postMessage object into every frame, Turnstile's cross-origin iframe
//   included, but a frame on another origin cannot read the nonce from our page.
// - A token is only ever handed to Supabase Auth as captchaToken; Supabase checks
//   it with Cloudflare, so a forged token gains nothing.

export const CAPTCHA_ORIGIN = 'https://autonfrc.com'
const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com'
const MAX_TOKEN = 4096
const MAX_HEIGHT = 600

export type CaptchaMessage =
  | { type: 'token'; token: string }
  | { type: 'error'; code: string }
  | { type: 'expired' }
  | { type: 'timeout' }
  | { type: 'size'; height: number }
  | { type: 'loadfail' }

/** Site keys and nonces are inserted into a script, so only plain characters pass. */
const SAFE = /^[A-Za-z0-9_-]{1,128}$/

export function buildCaptchaHtml(siteKey: string, nonce: string): string {
  if (!SAFE.test(siteKey)) throw new Error('bad site key')
  if (!SAFE.test(nonce)) throw new Error('bad nonce')
  const csp = [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${TURNSTILE_ORIGIN}`,
    `frame-src ${TURNSTILE_ORIGIN}`,
    `connect-src ${TURNSTILE_ORIGIN}`,
    "style-src 'unsafe-inline'",
    "img-src data:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
  return `<!doctype html>
<html><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}#w{display:inline-block}</style>
</head><body><div id="w"></div>
<script>
(function(){
  var N = ${JSON.stringify(nonce)};
  function send(m){ m.n = N; try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch (e) {} }
  var last = -1;
  function size(){ var h = document.getElementById('w').getBoundingClientRect().height; h = Math.ceil(h); if (h !== last) { last = h; send({type:'size', height:h}); } }
  try { new ResizeObserver(size).observe(document.getElementById('w')); } catch (e) { setInterval(size, 500); }
  window.__autonReady = function(){
    window.turnstile.render('#w', {
      sitekey: ${JSON.stringify(siteKey)},
      theme: 'dark',
      callback: function(t){ send({type:'token', token:String(t)}); },
      'expired-callback': function(){ send({type:'expired'}); },
      'timeout-callback': function(){ send({type:'timeout'}); },
      'error-callback': function(c){ send({type:'error', code:String(c)}); }
    });
  };
  var s = document.createElement('script');
  s.src = '${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit&onload=__autonReady';
  s.async = true;
  s.onerror = function(){ send({type:'loadfail'}); };
  document.head.appendChild(s);
})();
</script></body></html>`
}

/** The message, if it is one of ours with this instance's nonce; otherwise null. */
export function parseCaptchaMessage(data: unknown, nonce: string): CaptchaMessage | null {
  if (typeof data !== 'string' || data.length > MAX_TOKEN + 256) return null
  let m: any
  try { m = JSON.parse(data) } catch { return null }
  if (!m || typeof m !== 'object' || m.n !== nonce) return null
  switch (m.type) {
    case 'token':
      return typeof m.token === 'string' && m.token.length > 0 && m.token.length <= MAX_TOKEN && /^[A-Za-z0-9._-]+$/.test(m.token)
        ? { type: 'token', token: m.token } : null
    case 'error':
      return { type: 'error', code: typeof m.code === 'string' ? m.code.slice(0, 16) : '' }
    case 'expired': return { type: 'expired' }
    case 'timeout': return { type: 'timeout' }
    case 'loadfail': return { type: 'loadfail' }
    case 'size':
      return typeof m.height === 'number' && Number.isFinite(m.height)
        ? { type: 'size', height: Math.max(0, Math.min(MAX_HEIGHT, Math.round(m.height))) } : null
    default: return null
  }
}

/**
 * Loads the captcha WebView may make. Everything else is refused, and nothing is
 * opened elsewhere. Android asks only about top-frame loads; iOS also asks about
 * sub-frames, where Turnstile's own iframe must be let through.
 */
export function isAllowedCaptchaNavigation(url: string, isTopFrame = true): boolean {
  if (url === 'about:blank' || url === 'about:srcdoc') return true
  if (!isTopFrame && url.startsWith(`${TURNSTILE_ORIGIN}/`)) return true
  // The inline document itself, reported under its base URL.
  return url === CAPTCHA_ORIGIN || url === `${CAPTCHA_ORIGIN}/`
}

/** A random nonce for one WebView instance. */
export function makeNonce(randomBytes: (n: number) => Uint8Array): string {
  const b = randomBytes(18)
  let s = ''
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0')
  return s
}
