import React from 'react'
import { Modal, Platform, View } from 'react-native'
import { MOTION, usePresence } from '../../lib/motion'
import { useCloseOnRouteChange } from '../../lib/routeChange'
import { useBackGuard } from '../../lib/historyGuard'
type ViewRef_View = React.ComponentRef<typeof View>

const IS_WEB = Platform.OS === 'web'

// A Modal with AUTON's motion (polish v2, Group 3, B1/B10-B12/B15).
//   kind="dialog": the layer (scrim and sheet) fades in over 200ms, ease-out;
//     a child marked dataSet={{ sheet: '1' }} also settles from 0.97 scale.
//     It leaves in 160ms, ease-in.
//   kind="pop": an anchored menu. The layer fades in over 160ms and a child
//     marked dataSet={{ pop: '1' }} grows from 0.95 out of its trigger (give
//     it a transformOrigin pointing at the trigger); it shrinks back toward
//     the trigger in 128ms.
// Exits are about 20% shorter than entrances. Reduced motion: no scale, and
// the layer appears and disappears at once. Native keeps the platform fade.
// A dialog or menu its parent simply unmounts (rendered with visible={true}
// behind a condition) still leaves the same way: on unmount a copy of it that
// takes no input plays the exit and is then removed (web only, not under
// reduced motion).
// onExited runs once the exit has finished (a menu that its parent mounts
// conditionally closes itself with visible=false, then calls the parent's
// onClose from here).
export function MotionModal({ visible, kind = 'dialog', onRequestClose, onExited, noExitCopy, children }: {
  visible: boolean
  kind?: 'dialog' | 'pop'
  onRequestClose?: () => void
  onExited?: () => void
  /** Skip the exit copy on unmount (private text must not outlive its screen). */
  noExitCopy?: boolean
  children: React.ReactNode
}) {
  const exitMs = kind === 'pop' ? MOTION.popOut : MOTION.dialogOut
  const { mounted, state } = usePresence(visible, exitMs)
  // A route change closes it (owner, 2026-11-10).
  useCloseOnRouteChange(visible, onRequestClose)
  // The browser's back button or a phone's back swipe closes it instead of
  // leaving the page (owner, 2026-12-03; lib/historyGuard.ts).
  useBackGuard(visible && !!onRequestClose, onRequestClose)
  const wasMounted = React.useRef(mounted)
  React.useEffect(() => {
    if (wasMounted.current && !mounted) onExited?.()
    wasMounted.current = mounted
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted])
  const layerRef = React.useRef<ViewRef_View>(null)
  const mountedAt = React.useRef(Date.now())
  React.useLayoutEffect(() => () => {
    if (!IS_WEB || noExitCopy) return
    ghostExit(layerRef.current as unknown as HTMLElement | null, mountedAt.current, exitMs)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!IS_WEB) {
    return (
      <Modal visible={visible} transparent animationType={kind === 'pop' ? 'none' : 'fade'} onRequestClose={onRequestClose} onDismiss={onExited}>
        {children}
      </Modal>
    )
  }
  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onRequestClose}>
      <View
        ref={layerRef}
        {...({ dataSet: { layer: kind, state } } as object)}
        style={{ flex: 1, ...(state === 'out' ? { pointerEvents: 'none' as any } : null) }}
      >
        {children}
      </View>
    </Modal>
  )
}

// The exit copy: the modal's top-level element (a direct child of <body>,
// where the Modal portal puts it) is cloned, switched to its exit state and
// removed when the exit is done. Skipped when the modal was already leaving,
// when it lived under 80ms (a development double mount) and under reduced
// motion.
function ghostExit(layer: HTMLElement | null, mountedAt: number, exitMs: number) {
  if (typeof document === 'undefined' || !layer || !layer.isConnected) return
  if (Date.now() - mountedAt < 80 || layer.getAttribute('data-state') !== 'in') return
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  let top: HTMLElement = layer
  while (top.parentElement && top.parentElement !== document.body) top = top.parentElement
  if (top.parentElement !== document.body) return
  const ghost = top.cloneNode(true) as HTMLElement
  ghost.setAttribute('aria-hidden', 'true')
  ghost.setAttribute('inert', '')
  ghost.removeAttribute('id')
  ghost.style.pointerEvents = 'none'
  const ghostLayer = (ghost.matches('[data-layer]') ? ghost : ghost.querySelector('[data-layer]')) as HTMLElement | null
  ghostLayer?.setAttribute('data-state', 'out')
  document.body.appendChild(ghost)
  setTimeout(() => ghost.remove(), exitMs + 40)
}

/** For a menu drawn through a raw DOM portal (web): attach the returned ref
 *  to the portal's top-level element (it must also carry data-layer="pop"
 *  data-state="in"), and the menu leaves toward its trigger on unmount. */
export function useGhostExitRef(exitMs: number = MOTION.popOut): React.MutableRefObject<HTMLElement | null> {
  const ref = React.useRef<HTMLElement | null>(null)
  const at = React.useRef(Date.now())
  React.useLayoutEffect(() => () => {
    if (IS_WEB) ghostExit(ref.current, at.current, exitMs)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return ref
}
