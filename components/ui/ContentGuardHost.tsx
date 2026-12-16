import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../components/ui/ModalSheet'
import { SANS } from '../../lib/fonts'
import { useEffect, useState } from 'react'
import { Modal, Platform, Pressable, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { buttonStyles } from '../../lib/buttonStyles'
import { registerContentBlockedListener } from '../../lib/contentGuard'
import type { FilterResult } from '../../lib/contentFilter'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const FG = '#E7ECF2'
const MUTED = '#8A9099'
const BORDER = '#2C3540'
const PANEL = '#21282F'
const PANEL_INSET = '#161A20'

// The one place a blocked-content notice is shown. Mounted once at the app root
// (app/_layout.tsx) and driven by guardContent() in lib/contentGuard.ts.
//
// Centered modal, never a bottom sheet or a toast. Two looks, chosen by category:
//   profanity / slur -> "Content Not Allowed" + the reason
//   self_harm        -> "Support Is Available" + the crisis resources. Same
//                       button, but the tone is care, not a rule being enforced.
export function ContentGuardHost() {
  const [result, setResult] = useState<FilterResult | null>(null)

  useEffect(() => {
    registerContentBlockedListener(setResult)
    return () => registerContentBlockedListener(null)
  }, [])

  const close = () => setResult(null)

  return (
    <ModalSheet visible={result !== null} onClose={close}
      title={result?.title ?? 'Content Not Allowed'}
    >
          <ModalBody>{result?.reason}</ModalBody>

          {!!result?.support?.length && (
            <View style={{
              borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border)', BORDER) as any,
              backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
              padding: 14, gap: 8, marginBottom: theme.space.s24,
            }}>
              {result.support.map((line, i) => (
                <ModalBody>{line}</ModalBody>
              ))}
            </View>
          )}

          <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
            <Pressable
              onPress={close}
              style={({ pressed }) => ({ ...buttonStyles.ghost.container, opacity: pressed ? 0.7 : 1 })}
            >
              <Text style={buttonStyles.ghost.text as any}>OK</Text>
            </Pressable>
          </View>
</ModalSheet>
  )
}
