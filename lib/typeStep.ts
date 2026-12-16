// Type step for raw DOM text (owner, 2026-11-12). RN <Text> gets it from the
// Text patch in app/_layout.tsx; a raw <span>/<div> with a pixel font size uses
// ts(px) so it grows with the rest of the text on wide windows.
export function ts(px: number): string {
  return `calc(${px}px * var(--type-step, 1))`
}
