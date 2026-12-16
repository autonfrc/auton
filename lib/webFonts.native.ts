// Native: the app's fonts come from useFonts() (lib/fontMap.ts); there is no
// @font-face CSS or preload. This stub keeps the web-only WOFF2 files out of the
// Android bundle, where X.woff2 and X.ttf would clash as raw resources.
export function webFontFaceCss(): string { return '' }
export function webFontPreloadHrefs(_set: 'login' | 'all'): string[] { return [] }
