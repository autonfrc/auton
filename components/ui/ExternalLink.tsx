import { Linking, Platform, Text } from 'react-native'
import type { StyleProp, TextStyle } from 'react-native'
import { SUPPORT_EMAIL } from '../../lib/origins'

const IS_WEB = Platform.OS === 'web'

// Opens a page outside the app (the legal pages on autonfrc.com) in a new tab,
// so whatever the user was doing in the app (a half-filled sign-up form) is
// still there when they come back.
export function openExternal(url: string) {
  if (IS_WEB && typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener')
    return
  }
  Linking.openURL(url)
}

type LinkProps = {
  href: string
  children: React.ReactNode
  style?: StyleProp<TextStyle>
  testID?: string
}

// Inline text link to a page outside the app. On web it is a real <a>, so
// middle-click, copy-link and screen readers all work.
export function ExternalLink({ href, children, style, testID }: LinkProps) {
  if (IS_WEB) {
    return (
      <Text
        {...({ href, hrefAttrs: { target: '_blank', rel: 'noopener' } } as any)}
        accessibilityRole="link"
        testID={testID}
        style={style}
      >
        {children}
      </Text>
    )
  }
  return (
    <Text accessibilityRole="link" testID={testID} style={style} onPress={() => Linking.openURL(href)}>
      {children}
    </Text>
  )
}

const mailStyle: TextStyle = { textDecorationLine: 'underline' }

// The support address, always a mailto link AND selectable text: mailto does
// nothing on a machine with no mail app set up, so the address must also be
// copyable. Use this (or SupportText) wherever the address is shown.
export function SupportEmail({ style }: { style?: StyleProp<TextStyle> }) {
  const href = `mailto:${SUPPORT_EMAIL}`
  const selectable = IS_WEB ? ({ userSelect: 'text' } as any) : null
  if (IS_WEB) {
    return (
      <Text {...({ href } as any)} accessibilityRole="link" selectable style={[mailStyle, selectable, style]}>
        {SUPPORT_EMAIL}
      </Text>
    )
  }
  return (
    <Text accessibilityRole="link" selectable style={[mailStyle, style]} onPress={() => Linking.openURL(href)}>
      {SUPPORT_EMAIL}
    </Text>
  )
}

// Renders a message (typically an error from the app or an Edge Function) and
// turns every occurrence of the support address in it into a SupportEmail.
export function SupportText({ children, style, testID }: { children: string; style?: StyleProp<TextStyle>; testID?: string }) {
  const parts = children.split(SUPPORT_EMAIL)
  return (
    <Text style={style} testID={testID} selectable>
      {parts.map((part, i) => (
        <Text key={i}>
          {part}
          {i < parts.length - 1 ? <SupportEmail /> : null}
        </Text>
      ))}
    </Text>
  )
}
