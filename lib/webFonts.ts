import { Asset } from 'expo-asset'

// The app's three self-hosted families, one @font-face per weight (web only).
// Group 5 (2026-11-11): the same CSS is written into the static HTML by
// app/+html.tsx, so the browser applies the fonts as soon as they download;
// it used to exist only after the JavaScript bundle ran (app/_layout.tsx
// still injects it at runtime as a fallback). The WOFF2 files are subsets:
// scripts/subset-web-fonts.sh.
const faces: Array<{ family: string; weight: number; woff2: number; fallback: number; fallbackFormat: string }> = [
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  { family: 'Mona Sans', weight: 400, woff2: require('../assets/fonts/MonaSans-Regular.woff2'), fallback: require('../assets/fonts/MonaSans-Regular.ttf'), fallbackFormat: 'truetype' },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  { family: 'Mona Sans', weight: 500, woff2: require('../assets/fonts/MonaSans-Medium.woff2'), fallback: require('../assets/fonts/MonaSans-Medium.ttf'), fallbackFormat: 'truetype' },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  { family: 'Mona Sans', weight: 600, woff2: require('../assets/fonts/MonaSans-SemiBold.woff2'), fallback: require('../assets/fonts/MonaSans-SemiBold.ttf'), fallbackFormat: 'truetype' },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  { family: 'Mona Sans', weight: 700, woff2: require('../assets/fonts/MonaSans-Bold.woff2'), fallback: require('../assets/fonts/MonaSans-Bold.ttf'), fallbackFormat: 'truetype' },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  { family: 'Monaspace Neon', weight: 400, woff2: require('../assets/fonts/MonaspaceNeon-Regular.woff2'), fallback: require('../assets/fonts/MonaspaceNeon-Regular.otf'), fallbackFormat: 'opentype' },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  { family: 'Monaspace Neon', weight: 500, woff2: require('../assets/fonts/MonaspaceNeon-Medium.woff2'), fallback: require('../assets/fonts/MonaspaceNeon-Medium.otf'), fallbackFormat: 'opentype' },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  { family: 'Monaspace Neon', weight: 600, woff2: require('../assets/fonts/MonaspaceNeon-SemiBold.woff2'), fallback: require('../assets/fonts/MonaspaceNeon-SemiBold.otf'), fallbackFormat: 'opentype' },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  { family: 'Monaspace Neon', weight: 700, woff2: require('../assets/fonts/MonaspaceNeon-Bold.woff2'), fallback: require('../assets/fonts/MonaspaceNeon-Bold.otf'), fallbackFormat: 'opentype' },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  { family: 'Monaspace Krypton', weight: 400, woff2: require('../assets/fonts/MonaspaceKrypton-Regular.woff2'), fallback: require('../assets/fonts/MonaspaceKrypton-Regular.otf'), fallbackFormat: 'opentype' },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  { family: 'Monaspace Krypton', weight: 500, woff2: require('../assets/fonts/MonaspaceKrypton-Medium.woff2'), fallback: require('../assets/fonts/MonaspaceKrypton-Medium.otf'), fallbackFormat: 'opentype' },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  { family: 'Monaspace Krypton', weight: 600, woff2: require('../assets/fonts/MonaspaceKrypton-SemiBold.woff2'), fallback: require('../assets/fonts/MonaspaceKrypton-SemiBold.otf'), fallbackFormat: 'opentype' },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  { family: 'Monaspace Krypton', weight: 700, woff2: require('../assets/fonts/MonaspaceKrypton-Bold.woff2'), fallback: require('../assets/fonts/MonaspaceKrypton-Bold.otf'), fallbackFormat: 'opentype' },
]

// The native names (theme.fonts: 'MonaspaceKrypton_400Regular' etc.), each a
// single-face family. useFonts() used to register these on web; it no longer
// lists web files (Group 5), so they are declared here, on the same files (no
// extra download). As before, no weight descriptor: a heavier fontWeight on one
// of these names is synthesized from that face.
const WEIGHT_NAME: Record<number, string> = { 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold' }
const nativeName = (family: string, weight: number) => `${family.replace(/ /g, '')}_${weight}${WEIGHT_NAME[weight]}`

export function webFontFaceCss(): string {
  return faces.map(({ family, weight, woff2, fallback, fallbackFormat }) => {
    const woff2Uri = Asset.fromModule(woff2).uri
    const fallbackUri = Asset.fromModule(fallback).uri
    const src = `src:url('${woff2Uri}') format('woff2'),url('${fallbackUri}') format('${fallbackFormat}');`
    return `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;font-display:swap;${src}}\n`
      + `@font-face{font-family:'${nativeName(family, weight)}';font-style:normal;font-display:swap;${src}}`
  }).join('\n')
}

// Group 5: which faces a page preloads from its static HTML. The sign-in page
// preloads only the four it draws above the fold (preloading all twelve held
// its first paint back on a slow phone); the signed-in app preloads all twelve
// (on demand they arrived late enough to slow Home). Other pages preload none:
// with the @font-face rules in the HTML, a face loads as soon as text needs it.
// components/ui/WebFontPreloads.tsx renders these through expo-router's <Head>.
const LOGIN: Array<[string, number]> = [['Mona Sans', 400], ['Monaspace Krypton', 400], ['Monaspace Krypton', 600], ['Monaspace Krypton', 700]]
export function webFontPreloadHrefs(set: 'login' | 'all'): string[] {
  const list = set === 'all' ? faces : faces.filter(f => LOGIN.some(([fam, w]) => fam === f.family && w === f.weight))
  return list.map(f => Asset.fromModule(f.woff2).uri)
}
