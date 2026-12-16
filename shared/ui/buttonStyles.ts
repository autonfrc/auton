import { Platform } from 'react-native'
import { theme } from './theme'
import { cv } from './cv'

// ── Three-role action button system (Phase 1 design token pass, 2026-09-09) ──
// Not a new shared Button component — CLAUDE.md's own instruction for this
// item was explicit that a real component would be "too disruptive to the
// whole app." These are plain style-object constants any screen can spread
// onto its own Pressable/Text, same way every screen in this app already
// builds its own chips inline. Two objects per role (container for the
// Pressable, text for its label) since RN splits color/font onto Text
// separately from the View's border/background/padding.
//
// Roles, by intent, not by visual weight alone:
//   primary   — the one main action on a screen (Create/Save).
//   secondary — an "add" action (+ ADD TASK, + ADD MEMBER) — still an
//               invitation to act, just not the screen's one headline action.
//   ghost     — low-stakes (Cancel, a section-level minor action).
const IS_WEB = Platform.OS === 'web'
const MONO_LABEL = IS_WEB ? "'Monaspace Krypton', ui-monospace, monospace" : theme.fonts.mono

// Every button has a visible edge on any surface (owner, 2026-11-16): a 1px
// --border-str outline and a fill one step lighter than a panel (--panel-raised),
// which also differs from the page, the panel header band and the dark inner
// boxes. A selected chip uses the neutral selected fill (--secondary).
export const BUTTON_EDGE = cv('var(--border-str)', '#44484C') as any
export const BUTTON_FILL = cv('var(--panel-raised)', '#1E2123') as any
export const BUTTON_FILL_ACTIVE = cv('var(--secondary)', '#2E3640') as any

export const buttonStyles = {
  primary: {
    container: {
      backgroundColor: cv('var(--live)', '#58A6FF') as any,
      paddingVertical: 10,
      paddingHorizontal: 20,
      borderRadius: theme.radius.control,
    },
    text: {
      color: '#0C0D0F' as any, // dark text on the bright fill — never a token, this is fixed contrast against a fixed fill
      fontFamily: MONO_LABEL,
      fontSize: 11,
      fontWeight: '500' as const,
      letterSpacing: 0.5,
    },
  },
  secondary: {
    container: {
      backgroundColor: BUTTON_FILL,
      borderWidth: 1.5,
      borderColor: cv('var(--live)', '#58A6FF') as any,
      // B1: the standard chip height.
      minHeight: 32, justifyContent: 'center' as const, alignItems: 'center' as const,
      paddingHorizontal: 14,
      borderRadius: theme.radius.control,
    },
    text: {
      color: cv('var(--live)', '#58A6FF') as any,
      fontFamily: MONO_LABEL,
      fontSize: 11,
      fontWeight: '500' as const,
      letterSpacing: 0.5,
    },
  },
  ghost: {
    container: {
      backgroundColor: BUTTON_FILL,
      borderWidth: 1,
      borderColor: BUTTON_EDGE,
      // B1: the standard chip height.
      minHeight: 32, justifyContent: 'center' as const, alignItems: 'center' as const,
      paddingHorizontal: 14,
      borderRadius: theme.radius.control,
    },
    text: {
      color: cv('var(--muted)', '#83878B') as any,
      fontFamily: MONO_LABEL,
      fontSize: 11,
      fontWeight: '500' as const,
      letterSpacing: 0.5,
    },
  },
}

export type ButtonRole = keyof typeof buttonStyles
