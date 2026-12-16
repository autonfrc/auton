import React, { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { router } from 'expo-router'
import { ModalBody, ModalSheet } from './ModalSheet'
import { ModalBtn } from './ModalBtn'
import { SANS } from '../../lib/fonts'
import { cv } from '../../lib/cv'
import { theme } from '../../lib/theme'
import { useAuth } from '../../lib/AuthContext'
import { deviceSignOut, onDeviceSignOut, storedSessionNow } from '../../lib/deviceSignOut'
import { backupCount, queuedFor, uploadQueue } from '../../lib/offline/queue'

// Sign Out, from Settings and from Scouting while signed in offline. Entries still on
// this phone are never deleted by a sign-out the person didn't confirm. Who is signed
// in comes from storage: with an expired token and no signal, asking supabase-js waits
// for its refresh retries and then answers nobody.
export function useSignOutFlow({ qr = true }: { qr?: boolean } = {}) {
  const [guard, setGuard] = useState<{ n: number; busy: boolean; msg: string } | null>(null)
  const [failed, setFailed] = useState(false)
  async function waiting(): Promise<number> {
    const uid = storedSessionNow()?.user?.id
    if (!uid) return 0
    // A database that doesn't answer must not hold the sign-out up.
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<number>((r) => { timer = setTimeout(() => r(backupCount(uid)), 2500) })
    const n = await Promise.race([queuedFor(uid).then((x) => x.length), late])
    clearTimeout(timer)
    return n
  }
  const clear = async () => { if (!(await deviceSignOut())) setFailed(true) }

  async function signOut() {
    const n = await waiting()
    if (n) { setGuard({ n, busy: false, msg: '' }); return }
    await clear()
  }
  async function upload() {
    setGuard((g) => g && { ...g, busy: true, msg: '' })
    const r = await uploadQueue(true)
    const left = await waiting()
    if (!left) { setGuard(null); await clear(); return }
    setGuard({ n: left, busy: false, msg: r.offline ? 'Still no connection.' : `${left} could not be uploaded; see the Scouting page.` })
  }
  async function deleteAndSignOut() { setGuard(null); await clear() }

  const dialog = (
    <>
      <ModalSheet visible={!!guard} onClose={() => !guard?.busy && setGuard(null)} title="Scouting Entries Not Uploaded"
        error={guard?.msg || null} busy={guard?.busy}
        footer={<>
          <ModalBtn label="SIGN OUT AND DELETE" variant="destructive" disabled={guard?.busy} onPress={deleteAndSignOut} />
          <ModalBtn label="UPLOAD NOW" loading={guard?.busy} onPress={upload} />
        </>}>
        <View testID="queue-guard" style={{ gap: 12 }}>
          <ModalBody>{`${guard?.n ?? 0} scouting ${guard?.n === 1 ? 'entry on this phone hasn’t' : 'entries on this phone haven’t'} uploaded. Upload them now${qr ? ', show them as QR codes to your scouting lead on the Scouting page,' : ''} or sign out and delete them.`}</ModalBody>
          {qr && <View style={{ flexDirection: 'row' }}>
            <ModalBtn label="SHOW AS QR ON SCOUTING" variant="secondary" disabled={guard?.busy} onPress={() => { setGuard(null); router.push('/(app)/scout' as any) }} />
          </View>}
        </View>
      </ModalSheet>
      <ModalSheet visible={failed} onClose={() => setFailed(false)} title="Not Signed Out"
        footer={<ModalBtn label="CLOSE" onPress={() => setFailed(false)} />}>
        <ModalBody>This browser would not remove your sign-in. Clear this site’s data in the browser’s settings before anyone else uses it.</ModalBody>
      </ModalSheet>
    </>
  )
  return { signOut, dialog }
}

/** On the sign-in page: a session that can't be used right now (expired, no connection, past
 *  the 72 hours) is still stored, so the device is not signed out. Say so and offer it. */
export function StillSignedIn() {
  const { session, loading, offlineUserId } = useAuth()
  const [stored, setStored] = useState(false)
  const [shown, setShown] = useState(false)
  const flow = useSignOutFlow({ qr: false })
  const unusable = stored && !loading && !session && !offlineUserId
  useEffect(() => { if (unusable) setShown(true) }, [unusable])
  useEffect(() => {
    const look = () => setStored(!!storedSessionNow())
    look()
    return onDeviceSignOut(look)
  }, [session, loading])
  // It stays once shown: with the connection back, that person is signed in again for real.
  if (!stored || !(unusable || shown)) return <>{flow.dialog}</>
  return (
    <View testID="still-signed-in" style={{ borderWidth: 1, borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any, borderRadius: theme.radius.panel, padding: theme.space.s12, gap: 10, marginBottom: theme.space.s16, alignItems: 'flex-start' }}>
      <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--fg)', theme.colors.textHi) as any }}>
        {session ? 'Someone is signed in on this device. If that isn’t you, sign them out.' : 'Someone is still signed in on this device, and AUTON can’t reach the server to check it. If that isn’t you, sign them out.'}
      </Text>
      <ModalBtn label="SIGN OUT" variant="secondary" onPress={flow.signOut} />
      {flow.dialog}
    </View>
  )
}
