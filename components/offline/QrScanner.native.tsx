import React, { useEffect, useRef, useState } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { theme } from '../../lib/theme'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { BUTTON_TEXT, SANS } from '../../lib/fonts'

// Reads QR codes with the phone's rear camera on Android/iOS (native item #21,
// 2026-11-26; web: QrScanner.tsx with getUserMedia + jsQR). The camera starts
// only on a tap and stops when this unmounts (the dialog closes). Only QR codes
// are read; every new text goes to onCode, the same as on the web. No photo
// option on native yet (it would need an image picker).

const MUTED = theme.colors.textMid

function Btn({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button"
      style={{ minHeight: 40, paddingHorizontal: 14, justifyContent: 'center', borderWidth: 1, borderColor: BUTTON_EDGE, borderRadius: theme.radius.control, backgroundColor: BUTTON_FILL }}>
      <Text style={{ ...BUTTON_TEXT, color: theme.colors.textHi }}>{label}</Text>
    </Pressable>
  )
}

export function QrScanner({ onCode }: { onCode: (text: string) => void }) {
  const [permission, requestPermission] = useCameraPermissions()
  const [on, setOn] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const last = useRef('')
  const cb = useRef(onCode); cb.current = onCode
  useEffect(() => () => setOn(false), [])

  const start = async () => {
    setError(null)
    const p = permission?.granted ? permission : await requestPermission()
    if (p.granted) { setOn(true); return }
    setError(p.canAskAgain
      ? 'Camera access is needed to scan codes.'
      : 'Camera access is off for AUTON. Turn it on in the phone’s Settings.')
  }

  return (
    <View style={{ gap: 12 }}>
      <View style={{ width: '100%', aspectRatio: 1, maxWidth: 360, alignSelf: 'center', borderRadius: theme.radius.control, overflow: 'hidden',
        backgroundColor: theme.colors.inputBg, borderWidth: 1, borderColor: theme.colors.border, alignItems: 'center', justifyContent: 'center' }}>
        {on ? (
          <CameraView
            testID="qr-camera"
            style={{ width: '100%', height: '100%' }}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => {
              if (data && data !== last.current) { last.current = data; cb.current(data) }
            }}
          />
        ) : (
          <Text style={{ fontFamily: SANS, fontSize: 13, color: MUTED, padding: 16, textAlign: 'center' }}>Point the camera at the scout’s code.</Text>
        )}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
        {on ? <Btn label="STOP CAMERA" onPress={() => setOn(false)} /> : <Btn label="START CAMERA" onPress={start} />}
        {!!error && !permission?.canAskAgain && <Btn label="OPEN SETTINGS" onPress={() => { void Linking.openSettings() }} />}
      </View>
      {!!error && <Text style={{ fontFamily: SANS, fontSize: 13, color: theme.colors.danger, textAlign: 'center' }}>{error}</Text>}
    </View>
  )
}
