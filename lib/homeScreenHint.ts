// Whether to show the one-time "Add AUTON to your home screen" hint
// (components/ui/HomeScreenHint.tsx), and which steps: phones only (and an
// iPad, which reports itself as a Mac with touch), never when AUTON already
// runs from the home screen icon. Pure, so it is tested without a browser.
export type HintKind = 'ios' | 'android'

export const HOME_SCREEN_HINT_KEY = 'autonHomeScreenHintDone'

export function homeScreenHintKind(d: { ua: string; maxTouchPoints: number; standalone: boolean }): HintKind | null {
  if (d.standalone) return null
  const ua = d.ua
  const ipadAsMac = /Macintosh/.test(ua) && d.maxTouchPoints > 1
  if (/iPhone|iPad|iPod/.test(ua) || ipadAsMac) return 'ios'
  if (/Android/.test(ua) && d.maxTouchPoints > 0) return 'android'
  return null
}
