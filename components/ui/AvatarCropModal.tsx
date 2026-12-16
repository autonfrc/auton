import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { AVATAR_MSG } from '../../lib/avatarErrors'
import { ModalBtn } from '../../components/ui/ModalBtn'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../components/ui/ModalSheet'
import { MONO_LABEL, SANS } from '../../lib/fonts'
import React, { useEffect, useRef, useState } from 'react'
import { Modal, Platform, Pressable, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const PANEL       = '#21282F'
const PANEL_INSET = '#161A20'
const LIVE        = '#58A6FF'
const DANGER      = '#CC3333'

// Preview circle diameter on screen, and the resolution of the exported
// square PNG. displayScale maps between them so the canvas draw exactly
// mirrors what's shown — see handleSave.
const PREVIEW_SIZE = 260
const OUTPUT_SIZE   = 512
const MIN_ZOOM = 1
const MAX_ZOOM = 4

type Props = {
  visible: boolean
  /** The freshly-picked file — web only; native picking isn't wired yet
   *  (pickAvatar in settings.tsx returns early on native), so this modal
   *  renders nothing there. expo-image-manipulator is installed and ready
   *  for that follow-up, but there's no reachable native entry point to
   *  wire it into yet — left as a real gap, not a half-built stub. */
  file: File | null
  /** Cancel button or backdrop tap — discards the selection unchanged. */
  onCancel: () => void
  /** Performs the actual upload. Throw to surface an error inline. */
  onSave: (blob: Blob) => Promise<void>
  /** Fires after the brief "Saved" flash — parent closes the modal. */
  onSaved: () => void
}

export function AvatarCropModal({ visible, file, onCancel, onSave, onSaved }: Props) {
  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null)
  const [rotation, setRotation] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const dragRef  = useRef<{ startX: number; startY: number; startOffX: number; startOffY: number } | null>(null)
  const pinchRef = useRef<{ startDist: number; startZoom: number } | null>(null)

  // Load the selected file into a plain HTMLImageElement — used as both the
  // visible preview source (rendered as a raw <img>) and the canvas draw
  // source on save, so what's exported always matches what's shown.
  useEffect(() => {
    if (!IS_WEB || !file) { setImgEl(null); return }
    const url = URL.createObjectURL(file)
    const img = new window.Image()
    img.onload = () => {
      setImgEl(img)
      setRotation(0); setZoom(1); setOffset({ x: 0, y: 0 }); setError(''); setSaved(false)
    }
    img.onerror = () => setError(AVATAR_MSG.unreadable)
    img.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])

  const naturalW = imgEl?.naturalWidth ?? 1
  const naturalH = imgEl?.naturalHeight ?? 1
  const baseW = rotation % 180 === 0 ? naturalW : naturalH
  const baseH = rotation % 180 === 0 ? naturalH : naturalW
  const coverScale   = Math.max(PREVIEW_SIZE / baseW, PREVIEW_SIZE / baseH)
  const displayScale = coverScale * zoom
  const imgW = naturalW * displayScale
  const imgH = naturalH * displayScale

  function clampOffset(off: { x: number; y: number }, w: number, h: number) {
    const maxX = Math.max(0, (w - PREVIEW_SIZE) / 2)
    const maxY = Math.max(0, (h - PREVIEW_SIZE) / 2)
    return { x: Math.min(maxX, Math.max(-maxX, off.x)), y: Math.min(maxY, Math.max(-maxY, off.y)) }
  }

  // Re-clamp whenever zoom/rotation change so zooming out or rotating can
  // never leave a gap at the circle's edge.
  useEffect(() => {
    setOffset((prev) => clampOffset(prev, imgW, imgH))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, rotation, imgEl])

  function handleRotate() {
    setRotation((r) => (r + 90) % 360)
    setZoom(1)
    setOffset({ x: 0, y: 0 })
  }

  function pointFromEvent(e: any) {
    if (e.touches && e.touches.length > 0) return { x: e.touches[0].clientX, y: e.touches[0].clientY }
    return { x: e.clientX, y: e.clientY }
  }
  function touchDist(t0: any, t1: any) {
    return Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY)
  }

  function handlePointerDown(e: any) {
    if (e.touches && e.touches.length === 2) {
      pinchRef.current = { startDist: touchDist(e.touches[0], e.touches[1]), startZoom: zoom }
      return
    }
    const p = pointFromEvent(e)
    dragRef.current = { startX: p.x, startY: p.y, startOffX: offset.x, startOffY: offset.y }
  }

  function handlePointerMove(e: any) {
    if (pinchRef.current && e.touches && e.touches.length === 2) {
      e.preventDefault?.()
      const d = touchDist(e.touches[0], e.touches[1])
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pinchRef.current.startZoom * (d / pinchRef.current.startDist)))
      setZoom(nextZoom)
      return
    }
    if (!dragRef.current) return
    e.preventDefault?.()
    const p = pointFromEvent(e)
    const next = {
      x: dragRef.current.startOffX + (p.x - dragRef.current.startX),
      y: dragRef.current.startOffY + (p.y - dragRef.current.startY),
    }
    setOffset(clampOffset(next, imgW, imgH))
  }

  function handlePointerUp() {
    dragRef.current = null
    pinchRef.current = null
  }

  function handleWheel(e: any) {
    e.preventDefault?.()
    // 0.01 (the naive first pass) made a single mouse-wheel notch (deltaY
    // ~100-120) jump 30-40% of the whole 1-4 zoom range. Clamp the per-event
    // delta too, so a trackpad fling can't do the same in one burst.
    const delta = Math.max(-24, Math.min(24, e.deltaY))
    setZoom((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z - delta * 0.0025)))
  }

  async function handleSave() {
    if (!imgEl) return
    setSaving(true)
    setError('')
    try {
      const canvas = document.createElement('canvas')
      canvas.width = OUTPUT_SIZE
      canvas.height = OUTPUT_SIZE
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error(AVATAR_MSG.prepare)
      const ratio = OUTPUT_SIZE / PREVIEW_SIZE
      ctx.save()
      ctx.translate(OUTPUT_SIZE / 2 + offset.x * ratio, OUTPUT_SIZE / 2 + offset.y * ratio)
      ctx.rotate((rotation * Math.PI) / 180)
      ctx.drawImage(imgEl, -(imgW * ratio) / 2, -(imgH * ratio) / 2, imgW * ratio, imgH * ratio)
      ctx.restore()
      const blob: Blob | null = await new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'))
      if (!blob) throw new Error(AVATAR_MSG.prepare)
      await onSave(blob)
      setSaving(false)
      setSaved(true)
      setTimeout(() => { setSaved(false); onSaved() }, 900)
    } catch (err) {
      setSaving(false)
      // onSave throws plain messages (lib/avatarErrors.ts); anything else gets the generic one.
      setError(err instanceof Error && err.message ? err.message : AVATAR_MSG.generic)
    }
  }

  if (!IS_WEB) return null

  return (
    <ModalSheet visible={visible} onClose={onCancel}
      title="Crop Photo"
    >

          {React.createElement('div', {
            style: {
              width: PREVIEW_SIZE, height: PREVIEW_SIZE, borderRadius: PREVIEW_SIZE / 2,
              overflow: 'hidden', position: 'relative',
              backgroundColor: cv('var(--panel-inset)', PANEL_INSET),
              border: `1px solid ${cv('var(--border)', BORDER)}`,
              cursor: dragRef.current ? 'grabbing' : 'grab',
              touchAction: 'none',
            },
            onMouseDown: handlePointerDown,
            onMouseMove: handlePointerMove,
            onMouseUp: handlePointerUp,
            onMouseLeave: handlePointerUp,
            onTouchStart: handlePointerDown,
            onTouchMove: handlePointerMove,
            onTouchEnd: handlePointerUp,
            onWheel: handleWheel,
          },
            imgEl ? React.createElement('img', {
              src: imgEl.src,
              draggable: false,
              style: {
                position: 'absolute',
                left: PREVIEW_SIZE / 2 + offset.x,
                top: PREVIEW_SIZE / 2 + offset.y,
                width: imgW, height: imgH,
                marginLeft: -imgW / 2, marginTop: -imgH / 2,
                transform: `rotate(${rotation}deg)`,
                userSelect: 'none',
              },
            }) : null
          )}

          <ModalBody style={{ marginTop: 10, textAlign: 'center' }}>
            Drag to reposition · Scroll or pinch to zoom
          </ModalBody>

          {!!error && (
            <ModalError>{error}</ModalError>
          )}
          {saved && (
            <Text style={{ textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--live)', LIVE) as any, marginTop: 8 }}>
              Saved
            </Text>
          )}

          <View style={{ flexDirection: 'row', gap: 10, marginTop: 18, width: '100%' }}>
            <Pressable
              onPress={handleRotate}
              disabled={!imgEl || saving}
              style={({ pressed }) => ({
                paddingVertical: 10, paddingHorizontal: 12, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
                borderColor: BUTTON_EDGE,
                opacity: pressed || !imgEl || saving ? 0.7 : 1,
              })}
            >
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
                ↻ ROTATE
              </Text>
            </Pressable>
            <View style={{ flex: 1 }} />
            <ModalBtn label="CANCEL" variant="secondary" onPress={onCancel} disabled={saving} />
            <Pressable
              onPress={handleSave}
              disabled={!imgEl || saving}
              style={({ pressed }) => ({
                paddingVertical: 10, paddingHorizontal: 14, borderWidth: 1, borderRadius: theme.radius.control,
                borderColor: cv('var(--border-str)', BORDER_STR) as any,
                backgroundColor: BUTTON_FILL,
                opacity: pressed || !imgEl || saving ? 0.7 : 1,
              })}
            >
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
                {saving ? 'SAVING…' : 'SAVE'}
              </Text>
            </Pressable>
          </View>
</ModalSheet>
  )
}
