import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { BUTTON_TEXT, MONO_LABEL, SANS } from '../../lib/fonts'
import { useRef, useState } from 'react'
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { theme } from '../../lib/theme'
import { guardContent } from '../../lib/contentGuard'
import { useThemeColors } from '../../lib/ThemeContext'
import { useFileUpload } from '../../lib/useFileUpload'
import type { TeamFile } from '../../lib/teamFiles'
import { Spinner } from './Spinner'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const MUTED       = '#8A9099'
const TEXT_LOW    = '#636C78'
const SURFACE_ALT = '#262E37'
const FG          = '#E7ECF2'
const DANGER      = '#CC3333'

type Props = {
  teamNumber:  number
  onUploaded:  (file: TeamFile) => void
  onError?:    (message: string) => void
  context?:    string
  contextId?:  string
  chipVariant?: boolean
  /** 'white' — 1.5px --fg border, borderRadius 6, --fg text (no fill).
   *  Superseded on the Projects surfaces by 'grey' (recolor plan: white is
   *  reserved for selection only, never an action chip) but left exactly as
   *  it was for files.tsx's own "+ ADD FILE", which is out of that pass's
   *  scope and must keep its current look unchanged.
   *  'grey' — matches ActionChip's grey action-tier role used by every other
   *  "+ ADD X" chip on the Projects surfaces (project/[id].tsx's
   *  + ADD TASK/+ ADD SUB-PROJECT/+ ADD REQUEST, sub-team/[id].tsx's
   *  + ADD PROJECT): border-str border, a subtle rgba(255,255,255,0.05)
   *  fill, muted text, borderRadius 6.
   *  Default keeps chipVariant's original sharp-cornered --border look,
   *  still used by ideas/[cardId].tsx. */
  chipStyle?: 'default' | 'white' | 'grey'
}

const ACCEPT = [
  'image/jpeg,image/png,image/gif,image/webp',
  'application/pdf',
  'text/plain,text/csv',
  '.doc,.docx,.xls,.xlsx',
  '.step,.stp,.iges,.igs,.sldprt,.sldasm',
].join(',')

// Web-only. Native support requires expo-document-picker (future phase).
export function FileUpload({ teamNumber, onUploaded, onError, context, contextId, chipVariant, chipStyle = 'default' }: Props) {
  const colors  = useThemeColors()
  const { upload, uploading, progress, error } = useFileUpload()
  // Persist the <input> element across renders so the same file can be re-selected
  const inputRef = useRef<HTMLInputElement | null>(null)
  // Ideas' inline title prompt (item 14) — file is picked but held here until
  // the user confirms a title, rather than uploading immediately on select.
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [titleInput, setTitleInput] = useState('')

  function pickFile() {
    if (Platform.OS !== 'web') {
      onError?.('File upload requires the web version')
      return
    }

    if (!inputRef.current) {
      const input = document.createElement('input')
      input.type   = 'file'
      input.accept = ACCEPT
      input.onchange = async (e) => {
        const file = (e.target as HTMLInputElement).files?.[0]
        if (!file) return
        if (chipVariant) {
          setPendingFile(file)
          setTitleInput('')
        } else {
          try {
            const result = await upload(file, teamNumber, context, contextId)
            onUploaded(result)
          } catch (err: unknown) {
            onError?.((err instanceof Error ? err.message : null) ?? 'Upload failed')
          }
        }
        input.value = ''  // reset so the same file can be re-selected
      }
      inputRef.current = input
    }

    inputRef.current.click()
  }

  async function confirmUpload() {
    if (!pendingFile || !titleInput.trim()) return
    if (!(await guardContent(titleInput))) return
    const file = pendingFile
    try {
      const result = await upload(file, teamNumber, context, contextId, titleInput.trim())
      setPendingFile(null)
      setTitleInput('')
      onUploaded(result)
    } catch (err: unknown) {
      onError?.((err instanceof Error ? err.message : null) ?? 'Upload failed')
    }
  }

  function cancelUpload() {
    setPendingFile(null)
    setTitleInput('')
  }

  if (chipVariant) {
    if (pendingFile) {
      return (
        <View style={{ gap: 8, minWidth: 220 }}>
          <TextInput
            value={titleInput}
            onChangeText={setTitleInput}
            placeholder="File title…"
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
            autoFocus
            style={{
              fontFamily: SANS, fontSize: 13, color: cv('var(--fg)', FG) as any,
              backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
              borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
              borderRadius: theme.radius.control, padding: 12,
              ...(IS_WEB ? { outline: 'none' } : null),
            }}
          />
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }} numberOfLines={1}>
            {pendingFile.name}
          </Text>
          {!titleInput.trim() && (
            <Text style={{ fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any }}>
              Title required
            </Text>
          )}
          {!!error && <Text style={{ fontFamily: SANS, fontSize: 11, color: cv('var(--danger)', DANGER) as any }}>{error}</Text>}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pressable
              onPress={cancelUpload}
              disabled={uploading}
              style={({ pressed }) => ({
                paddingVertical: 8, paddingHorizontal: 12, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
                borderColor: BUTTON_EDGE, opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>CANCEL</Text>
            </Pressable>
            <Pressable
              onPress={confirmUpload}
              disabled={uploading || !titleInput.trim()}
              style={({ pressed }) => ({
                paddingVertical: 8, paddingHorizontal: 12, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
                borderColor: cv('var(--border-str)', BORDER_STR) as any,
                opacity: (pressed || uploading || !titleInput.trim()) ? 0.5 : 1,
              })}
            >
              {uploading ? (
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
                  {progress < 95 ? `${progress}%` : '…'}
                </Text>
              ) : (
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>UPLOAD</Text>
              )}
            </Pressable>
          </View>
        </View>
      )
    }

    if (chipStyle === 'white') {
      // Kept exactly as it was for files.tsx — 1.5px --fg border,
      // borderRadius 6, --fg text, no fill. Out of the recolor plan's
      // scope (Projects tab only); see 'grey' below for the Projects look.
      return (
        <View>
          <Pressable
            onPress={pickFile}
            style={({ pressed }) => ({
              paddingVertical: 7, paddingHorizontal: 14,
              borderWidth: 1.5, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
              borderColor: cv('var(--fg)', FG) as any,
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
              + ADD FILE
            </Text>
          </Pressable>
          {!!error && <Text style={{ fontFamily: SANS, fontSize: 11, color: cv('var(--danger)', DANGER) as any, marginTop: 4 }}>{error}</Text>}
        </View>
      )
    }

    if (chipStyle === 'grey') {
      // Matches ActionChip's GREY_ACTION_ROLE exactly (projects.tsx) — the
      // Projects tab's grey action tier: border-str border, a subtle
      // rgba(255,255,255,0.05) fill, muted text.
      return (
        <View>
          <Pressable
            onPress={pickFile}
            style={({ pressed }) => ({
              paddingVertical: 7, paddingHorizontal: 14,
              borderWidth: 1, borderRadius: theme.radius.control,
              borderColor: cv('var(--border-str)', BORDER_STR) as any,
              backgroundColor: 'rgba(255,255,255,0.05)',
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
              + ADD FILE
            </Text>
          </Pressable>
          {!!error && <Text style={{ fontFamily: SANS, fontSize: 11, color: cv('var(--danger)', DANGER) as any, marginTop: 4 }}>{error}</Text>}
        </View>
      )
    }

    // Item 13: identical treatment to Ideas' "+ LINK" chip — same 32px
    // visible box, colors.border, Krypton mono, fg text. Outer Pressable
    // stays a real 44px touch target (hitSlop doesn't expand the clickable
    // box on web); only the visible chip is 32px.
    return (
      <View>
        <Pressable
          style={({ pressed }) => ({ minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-start', opacity: pressed ? 0.7 : 1 })}
          onPress={pickFile}
        >
          <View style={{ height: 32, justifyContent: 'center', paddingHorizontal: 10, borderWidth: 1, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL }}>
            <Text style={{ ...BUTTON_TEXT, color: cv('var(--fg)', FG) as any }}>
              + ADD FILE
            </Text>
          </View>
        </Pressable>
        {!!error && <Text style={{ fontFamily: SANS, fontSize: 11, color: cv('var(--danger)', DANGER) as any, marginTop: 4 }}>{error}</Text>}
      </View>
    )
  }

  const s = makeStyles(colors)

  return (
    <View>
      <Pressable
        style={({ pressed }) => [s.btn, pressed && s.pressed]}
        onPress={pickFile}
        disabled={uploading}
      >
        {uploading ? (
          <View style={s.row}>
            <Spinner size="small" />
            <Text style={s.progressLabel}>
              {progress < 95 ? `Uploading ${progress}%` : 'Registering…'}
            </Text>
          </View>
        ) : (
          <Text style={s.label}>+ Upload File</Text>
        )}
      </Pressable>
      {!!error && <Text style={s.errorText}>{error}</Text>}
    </View>
  )
}

function makeStyles(colors: ReturnType<typeof useThemeColors>) {
  return StyleSheet.create({
    btn: {
      paddingVertical:  theme.space.s12,
      paddingHorizontal: theme.space.s16,
      borderRadius:     theme.radius.control,
      borderWidth:      1,
      borderColor:      colors.border,
      backgroundColor:  colors.surface,
      alignItems:       'center',
      justifyContent:   'center',
      minHeight:        44,
    },
    pressed:       { opacity: 0.6 },
    row:           { flexDirection: 'row', alignItems: 'center', gap: theme.space.s8 },
    label:         { ...theme.type.bodyBold, color: colors.textHi },
    progressLabel: { ...theme.type.body, color: colors.textMid },
    errorText:     { ...theme.type.caption, color: colors.danger, marginTop: theme.space.s4 },
  })
}
