// Single-theme stub. Auton has ONE theme (dark machined-metal) — no switching.
// useThemeColors() always returns darkColors. useColorSchemeContext() is a noop
// kept for call-site compatibility while screens are migrated.
import { darkColors, type ColorPalette } from './theme'

export function useThemeColors(): ColorPalette {
  return darkColors
}

export function useColorSchemeContext() {
  return { colorScheme: 'dark' as const, toggleColorScheme: () => {} }
}
