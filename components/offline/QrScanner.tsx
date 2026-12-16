import React, { useEffect, useRef, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import jsQR from 'jsqr'
import { theme } from '../../lib/theme'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { BUTTON_TEXT, SANS } from '../../lib/fonts'

// Reads QR codes with the phone's rear camera (web: getUserMedia + jsQR, which
// also works in iOS Safari where BarcodeDetector is missing). The camera starts
// only on a tap (Safari's rule) and stops when the dialog closes. CHOOSE PHOTO
// reads a code from a picture instead. Every text found goes to onCode.

const IS_WEB = Platform.OS === 'web'
const MUTED = theme.colors.textMid

function readImage(source: CanvasImageSource, w: number, h: number, canvas: HTMLCanvasElement): string | null {
  const scale = Math.min(1, 1000 / Math.max(w, h))
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data ?? null
}

function Btn({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button"
      style={{ minHeight: 40, paddingHorizontal: 14, justifyContent: 'center', borderWidth: 1, borderColor: BUTTON_EDGE, borderRadius: theme.radius.control, backgroundColor: BUTTON_FILL }}>
      <Text style={{ ...BUTTON_TEXT, color: theme.colors.textHi }}>{label}</Text>
    </Pressable>
  )
}

export function QrScanner({ onCode }: { onCode: (text: string) => void }) {
  const video = useRef<HTMLVideoElement | null>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const file = useRef<HTMLInputElement | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const [on, setOn] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const last = useRef<string>('')
  const cb = useRef(onCode); cb.current = onCode

  const stop = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; setOn(false) }
  useEffect(() => stop, [])

  useEffect(() => {
    if (!on) return
    let raf = 0, t = 0
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (now - t < 150) return
      t = now
      const v = video.current, c = canvas.current
      if (!v || !c || v.readyState < 2) return
      const text = readImage(v, v.videoWidth, v.videoHeight, c)
      if (text && text !== last.current) { last.current = text; cb.current(text) }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [on])

  const start = async () => {
    setError(null)
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      stream.current = s
      if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => {}) }
      setOn(true)
    } catch {
      setError('The camera could not start. Allow camera access for this site, or use CHOOSE PHOTO.')
    }
  }

  const fromPhoto = (f: File | undefined) => {
    if (!f || !canvas.current) return
    const url = URL.createObjectURL(f)
    const img = new Image()
    img.onload = () => {
      const text = readImage(img, img.naturalWidth, img.naturalHeight, canvas.current!)
      URL.revokeObjectURL(url)
      if (text) cb.current(text); else setError('No code found in that photo.')
    }
    img.src = url
  }

  if (!IS_WEB) return <Text style={{ fontFamily: SANS, color: MUTED }}>Scanning works in the web app for now.</Text>
  return (
    <View style={{ gap: 12 }}>
      <View style={{ width: '100%', aspectRatio: 1, maxWidth: 360, alignSelf: 'center', borderRadius: theme.radius.control, overflow: 'hidden',
        backgroundColor: theme.colors.inputBg, borderWidth: 1, borderColor: theme.colors.border, alignItems: 'center', justifyContent: 'center' }}>
        {React.createElement('video', { ref: video, muted: true, playsInline: true, 'data-testid': 'qr-video',
          style: { width: '100%', height: '100%', objectFit: 'cover', display: on ? 'block' : 'none' } })}
        {!on && <Text style={{ fontFamily: SANS, fontSize: 13, color: MUTED, padding: 16, textAlign: 'center' }}>Point the camera at the scout&rsquo;s code.</Text>}
      </View>
      {React.createElement('canvas', { ref: canvas, style: { display: 'none' } })}
      {React.createElement('input', { ref: file, type: 'file', accept: 'image/*', 'data-testid': 'qr-photo', style: { display: 'none' },
        onChange: (e: { target: HTMLInputElement }) => { fromPhoto(e.target.files?.[0]); e.target.value = '' } })}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
        {on ? <Btn label="STOP CAMERA" onPress={stop} /> : <Btn label="START CAMERA" onPress={start} />}
        <Btn label="CHOOSE PHOTO" onPress={() => file.current?.click()} />
      </View>
      {!!error && <Text style={{ fontFamily: SANS, fontSize: 13, color: theme.colors.danger, textAlign: 'center' }}>{error}</Text>}
    </View>
  )
}
