import { useEffect, type ReactElement } from 'react'
import { watchKeyboard } from '../lib/safeArea'
import { installErrorReporting } from '../lib/errorReporting'
import { webFontFaceCss } from '../lib/webFonts'
import { rootFontMap } from '../lib/fontMap'
import { Stack, DarkTheme, ThemeProvider, router, usePathname } from 'expo-router'
import Head from 'expo-router/head'
import { useFonts } from 'expo-font'
import * as SplashScreen from 'expo-splash-screen'
import { NativeSafeArea } from '../components/ui/NativeSafeArea'
import { Platform, Pressable, StyleSheet, Text, TextInput } from 'react-native'
import { AuthProvider } from '../lib/AuthContext'
import { ContentGuardHost } from '../components/ui/ContentGuardHost'
import { AppUpdateNotice } from '../components/ui/AppUpdateNotice'
import { useThemeColors } from '../lib/ThemeContext'
import { darkColors } from '../lib/theme'
import { dropSessionOnKiosk, loadKioskToken } from '../lib/kiosk'
import { installTouchHitAreas } from '../lib/touchHitAreas'
import { installPressFeedback } from '../lib/pressFeedback'
import { registerServiceWorker } from '../lib/offline/registerServiceWorker'

const IS_WEB = Platform.OS === 'web'


// expo-router's NavigationContainer defaults to React Navigation's light
// DefaultTheme (background rgb(242,242,242)) unless a theme is provided —
// that light screen container sits behind every route's own content and
// shows through during route transitions/resizes as a grey flash. Auton
// has one theme (dark, see CLAUDE.md); pin the nav theme's background to
// match so nothing but our own dark bg is ever behind a screen.
const navTheme = { ...DarkTheme, colors: { ...DarkTheme.colors, background: darkColors.bg } }

// react-native-web's Text bakes `color: 'black'` into its own base style
// (`text$raw` in react-native-web/dist/exports/Text/index.js) — a real style
// applied directly to the element, ahead of anything inherited from
// html/body. An element's own specified value always wins over inheritance
// no matter how low its specificity, so the CSS default on html/body/#root
// (app/+html.tsx) can never reach an actual <Text> — only helps raw DOM text
// outside RN's Text wrapper. React's defaultProps mechanism can't fix this
// either: it only replaces `style` when a Text passes NO style prop at all,
// and every real Text in this app already passes *some* style object.
// The only point that sees every Text's final style, after the caller's own
// style has been resolved but before react-native-web renders it, is Text's
// own render function — so that's what gets patched, once, at module load.
// Prepending our default into the style array (not replacing it) means a
// caller's own `color` — placed later in the array — still wins normally;
// this only fills the gap when nothing else sets one. Guarded against
// double-wrapping across Fast Refresh reloads in dev.
// Default is textLow (the most muted token), not textMid or a loaded-text
// color — unloaded/placeholder text should read as visibly softer than
// loaded content, never an attempt to match whatever color it'll become.
// Type step (owner, 2026-11-12): text is a little larger on wide windows,
// with no zoom and no change to spacing. Every web Text's pixel fontSize and
// lineHeight become calc(Npx * var(--type-step)); app/+html.tsx sets the step
// by window width (1 below 1680px). Pure CSS, so the static HTML and the
// first client render match (no hydration difference). Native is unchanged.
function typeStep(style: unknown): { fontSize?: string; lineHeight?: string } | null {
  if (Platform.OS !== 'web' || !style) return null
  const flat = StyleSheet.flatten(style as never) as { fontSize?: unknown; lineHeight?: unknown } | undefined
  if (!flat) return null
  const out: { fontSize?: string; lineHeight?: string } = {}
  if (typeof flat.fontSize === 'number') out.fontSize = `calc(${flat.fontSize}px * var(--type-step, 1))`
  if (typeof flat.lineHeight === 'number') out.lineHeight = `calc(${flat.lineHeight}px * var(--type-step, 1))`
  return out.fontSize || out.lineHeight ? out : null
}
const NATIVE_MAX_FONT_SCALE = 1.3
type PatchableText = { render: (props: unknown, ref: unknown) => ReactElement; __autonColorPatched?: boolean }
const PatchableText = Text as unknown as PatchableText
if (!PatchableText.__autonColorPatched) {
  const originalRender = PatchableText.render
  PatchableText.render = (props, ref) => {
    const { style, ...rest } = props as { style?: unknown }
    // Native: text follows the phone's text size up to 1.3x (native item 9,
    // 2026-11-26), so layouts hold; a screen can pass its own maxFontSizeMultiplier.
    const scale = Platform.OS !== 'web' ? { maxFontSizeMultiplier: NATIVE_MAX_FONT_SCALE } : null
    return originalRender({ ...scale, ...rest, style: [{ color: darkColors.textLow }, style, typeStep(style)] }, ref)
  }
  PatchableText.__autonColorPatched = true
}
// The same cap for text fields (native only).
const PatchableInput = TextInput as unknown as PatchableText
if (Platform.OS !== 'web' && !PatchableInput.__autonColorPatched && typeof PatchableInput.render === 'function') {
  const originalInputRender = PatchableInput.render
  PatchableInput.render = (props, ref) => originalInputRender({ maxFontSizeMultiplier: NATIVE_MAX_FONT_SCALE, ...(props as object) }, ref)
  PatchableInput.__autonColorPatched = true
}

// Instant press feedback on the web (owner's iPhone report, 2026-12-15):
// react-native-web holds every Pressable's pressed state back 50 ms after the
// touch starts (its default delayPressIn), so a ({ pressed }) style showed
// late on a phone. A caller's own delayPressIn still wins. Pressable is
// memo(forwardRef(render)); the render inside is patched once.
type PatchablePressable = { type?: { render?: (props: unknown, ref: unknown) => ReactElement; __autonPressPatched?: boolean } }
const PressInner = (Pressable as unknown as PatchablePressable).type
if (Platform.OS === 'web' && PressInner && typeof PressInner.render === 'function' && !PressInner.__autonPressPatched) {
  const originalPressRender = PressInner.render
  PressInner.render = (props, ref) => originalPressRender(
    (props as { delayPressIn?: number }).delayPressIn == null ? { ...(props as object), delayPressIn: 0 } : props, ref)
  PressInner.__autonPressPatched = true
}

// A kiosk device (lib/kiosk.ts) stays on /kiosk until the starter's password
// ends it there. It has no session, so every other screen would only offer the
// sign-in page anyway; this keeps the kiosk from being left on one by accident.
function KioskLock() {
  const pathname = usePathname()
  useEffect(() => {
    let live = true
    loadKioskToken().then((t) => {
      if (!t) return
      void dropSessionOnKiosk()
      if (live && pathname !== '/kiosk') router.replace('/kiosk')
    })
    return () => { live = false }
  }, [pathname])
  return null
}

function RootStackInner() {
  const colors = useThemeColors()
  return (
    <ThemeProvider value={navTheme}>
      {/* expo-router vendors react-helmet-async internally and its static
          export ALWAYS captures a Helmet-rendered <title> into the exported
          HTML — whether or not any screen ever uses <Head>. With nothing
          feeding it, that capture came out as an empty `<title data-rh="true">`,
          landing in dist/index.html ahead of app/+html.tsx's own real <title>
          (confirmed via `npx expo export --platform web` + grepping the
          output — this is baked into the export pipeline, not something a
          Stack.Screen `title` option or app/+html.tsx can reach). Simple
          first-<title>-match link-preview scrapers saw that empty tag and
          showed no text preview at all — this is why autonfrc.com never
          showed one while the landing site (a plain static page, a single
          real <title>, no second injector) did. Mounting <Head> here feeds
          the SAME real title into that capture, so both the empty slot and
          app/+html.tsx's tag now say the same correct thing — harmless
          duplication, not full de-duplication (the empty-title emission
          itself isn't something app code can suppress), but it means no
          parser can read an empty title any more regardless of which
          <title> tag it grabs. */}
      <Head>
        <title>AUTON</title>
      </Head>
      <NativeSafeArea>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.bg },
          animation: 'fade',
          // Sets document.title client-side after hydration (React Navigation's
          // useDocumentTitle effect) — real but separate from the static-export
          // <title> issue fixed by <Head> below; see that comment for the actual
          // SSR fix.
          title: 'AUTON',
        }}
      />
      <KioskLock />
      </NativeSafeArea>
    </ThemeProvider>
  )
}

// ── Web multi-weight @font-face injection ──────────────────────────────────────
// Many screens reference a single literal family name on web (e.g. 'Mona Sans')
// across several fontWeight values, relying on the browser to pick the matching
// static face — the same pattern previously used for the Google-Fonts-hosted
// 'Geist'/'Geist Mono' families. Since Mona Sans / Monaspace aren't on Google
// Fonts, we self-host: one @font-face per weight, same family name. Expo web
// needs resolved bundler URIs (not static paths), so this runs once at runtime
// via expo-asset rather than as a static <link> in app/+html.tsx.
// Each face now ships as WOFF2 (46.7% smaller across all 12 files, ~3.3MB ->
// ~1.8MB — every modern browser supports it) with the original TTF/OTF as the
// src fallback for anything that doesn't. Only this web-only injection changed;
// useFonts() below still requires the original files — WOFF2 isn't a format the
// native font loader understands, and that hook exists for native, not web.
// 44px tap areas on touch screens (see lib/touchHitAreas.ts). Web only.
if (Platform.OS === 'web' && typeof document !== 'undefined') installTouchHitAreas()
// Hover and press feedback on every button-sized control (lib/pressFeedback.ts). Web only.
if (Platform.OS === 'web' && typeof document !== 'undefined') installPressFeedback()

if (Platform.OS === 'web' && typeof document !== 'undefined' && !document.getElementById('auton-webfonts')) {
  const css = webFontFaceCss()
  const style = document.createElement('style')
  style.id = 'auton-webfonts'
  style.textContent = css
  document.head.appendChild(style)
}

// expo-router's static web export auto-generates <link rel="preload" as="font">
// tags from exactly the files useFonts() below requires — separate from, and
// unaware of, the @font-face injection above. On web that used to mean the
// browser preloaded the (larger) TTF/OTF while the injected @font-face rule's
// src list actually rendered with the (smaller) WOFF2, so BOTH ended up
// fetched: the TTF wastefully via preload, the WOFF2 because it's what's
// applied. Native has no such preload step and needs the real font files (no
// native font loader here understands WOFF2), so the map is platform-split:
// WOFF2 on web (matches what's actually rendered, so the auto-preload now
// warms the right file), original TTF/OTF everywhere else.
// Native: the original TTF/OTF files (lib/fontMap.ts). Web: an empty map
// (lib/fontMap.web.ts), since the web fonts come from lib/webFonts.ts. Split by
// file, not by IS_WEB, because Metro bundles every require() it can see: with both
// sets in one file Android got X.ttf and X.woff2, which clash as raw resources.

// Native: keep the splash screen up until the fonts are in. Rendering before
// they load made Android measure text with the fallback font and keep those
// widths when the wider real font arrived, so labels lost their last word
// ("SIGN IN" showed "SIGN"; Test Lab, 2026-11-26).
if (Platform.OS !== 'web') SplashScreen.preventAutoHideAsync().catch(() => {})

export default function RootLayout() {
  // Mona Sans (UI text) + Monaspace Neon (numbers/data) + Monaspace Krypton (tiny tracked
  // labels) — bundled as local assets, NOT on Google Fonts. See CLAUDE.md "Learned rules".
  // Native loads the TTF/OTF files here. On web the faces come from
  // lib/webFonts.ts (static HTML + runtime CSS); listing them here made the
  // export preload all twelve on every page (Group 5).
  const [fontsLoaded, fontError] = useFonts(rootFontMap)
  const fontsReady = IS_WEB || fontsLoaded || !!fontError
  useEffect(() => { if (!IS_WEB && fontsReady) SplashScreen.hideAsync().catch(() => {}) }, [fontsReady])
  // Anonymous, scrubbed error reports (owner, 2026-11-24; lib/errorReporting.ts).
  useEffect(() => { installErrorReporting() }, [])
  // Offline scouting (lib/offline/registerServiceWorker.ts): app host only, after load.
  useEffect(() => { registerServiceWorker() }, [])
  // Bottom safe-area inset only while the keyboard is closed (lib/safeArea.ts).
  useEffect(() => (IS_WEB ? watchKeyboard() : undefined), [])
  // A font that fails to load must not leave the app on its splash screen.
  if (!fontsReady) return null
  return (
    <AuthProvider>
      <RootStackInner />
      {/* One modal host for every blocked-content notice — see lib/contentGuard.ts */}
      <ContentGuardHost />
      {/* The server needs a newer app: lib/appVersion.ts */}
      <AppUpdateNotice />
    </AuthProvider>
  )
}
