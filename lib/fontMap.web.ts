// Web: nothing for useFonts(). The @font-face rules in lib/webFonts.ts load the
// WOFF2 files (in the static HTML and at runtime); listing files here would make
// the static export preload them a second time. Native: lib/fontMap.ts.
export const rootFontMap: Record<string, number> = {}
