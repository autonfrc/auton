import { BUTTON_FILL } from '../../lib/buttonStyles'
import { useRef, useState } from 'react'
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { supabase } from '../../lib/supabase'
import { theme } from '../../lib/theme'
import { useThemeColors } from '../../lib/ThemeContext'
import { fileIcon, formatBytes, getTeamFileLink, StorageAccessError } from '../../lib/teamFiles'
import type { TeamFile } from '../../lib/teamFiles'
import { Spinner } from './Spinner'
import { MONO_LABEL } from '../../lib/fonts'
import { FORMER_MEMBER } from '../../lib/formerMember'
import { DeleteConfirmModal } from './DeleteConfirmModal'

type Props = {
  file:       TeamFile
  onDeleted:  (fileId: string) => void
  /** Flat divider-row treatment (bottom border only, no own border/background/
   *  radius/margin) instead of the default standalone card — for surfaces that
   *  list files alongside other flat rows (e.g. sub-team/[id].tsx's unified
   *  Files & Links list), where the card's own border+background nested inside
   *  an already-bordered Panel reads as a redundant second shading layer. */
  flat?: boolean
  /** flat mode only — omits the bottom divider on the last row. */
  last?: boolean
}

// Signed URL cache is per-component-instance (useRef) → automatically cleared when
// the component unmounts (team switch, logout, navigate away). Reused for 4 of
// the link's 5 minutes (TEAM_FILE_LINK_SECONDS).
const URL_TTL_MS = 4 * 60 * 1000

export function FileRow({ file, onDeleted, flat, last }: Props) {
  const colors = useThemeColors()
  const urlCache = useRef<{ url: string; expiresAt: number } | null>(null)

  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [deleting, setDeleting]       = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // Delete is always offered now -- delete-file (the server, the real gate)
  // allows any team member, not just the uploader or an admin, so a client
  // gate here would just be dead weight inviting someone to "restore" it
  // (same reasoning inventory.tsx documents for its own dropped canWrite).
  const date = new Date(file.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

  async function handleDownload() {
    setDownloading(true)
    setDownloadError(null)
    try {
      const now = Date.now()
      let url: string
      if (urlCache.current && urlCache.current.expiresAt > now) {
        url = urlCache.current.url
      } else {
        url = await getTeamFileLink(file.id)
        urlCache.current = { url, expiresAt: now + URL_TTL_MS }
      }
      if (Platform.OS === 'web') {
        // <a download> is ignored for cross-origin URLs (Supabase Storage).
        // Fetch as blob → blob:// URL is same-origin → download attribute works.
        // no-store: the browser keeps no copy that could open after access ends.
        const res  = await fetch(url, { cache: 'no-store' })
        const blob = await res.blob()
        const obj  = URL.createObjectURL(blob)
        const a    = document.createElement('a')
        a.href     = obj
        a.download = file.filename
        a.click()
        URL.revokeObjectURL(obj)
      } else {
        await Linking.openURL(url)
      }
    } catch (err) {
      urlCache.current = null
      setDownloadError(err instanceof StorageAccessError ? 'Access denied' : 'Download failed — try again')
    } finally {
      setDownloading(false)
    }
  }

  async function handleDelete() {
    setConfirmDelete(false)
    setDeleting(true)
    setDeleteError(null)
    const { data, error } = await supabase.functions.invoke('delete-file', {
      body: { file_id: file.id },
    })
    setDeleting(false)
    if (error || !data?.deleted) {
      setDeleteError(error?.message ?? data?.error ?? 'Delete failed')
      return
    }
    onDeleted(file.id)
  }

  const s = makeStyles(colors, flat, last)

  return (
    <>
      <View style={s.row}>
        <Text style={s.icon}>{fileIcon(file.mime_type)}</Text>

        <View style={s.info}>
          <Text style={s.name} numberOfLines={1}>{file.title?.trim() ? file.title : file.filename}</Text>
          <Text style={s.meta}>
            {formatBytes(file.size_bytes)}
            {file.uploader_id ? '' : `  ·  ${FORMER_MEMBER}`}
            {'  ·  '}{date}
          </Text>
          {!!downloadError && <Text style={s.errorText}>{downloadError}</Text>}
          {!!deleteError && <Text style={s.errorText}>{deleteError}</Text>}
        </View>

        <View style={s.actions}>
          <Pressable
            style={({ pressed }) => [s.actionBtn, s.downloadBtn, pressed && s.pressed]}
            onPress={handleDownload}
            disabled={downloading}
          >
            {downloading
              ? <Spinner size="small" />
              : <Text style={s.downloadLabel}>↓</Text>
            }
          </Pressable>

          <Pressable
            style={({ pressed }) => [s.actionBtn, s.deleteBtn, pressed && s.pressed]}
            onPress={() => setConfirmDelete(true)}
            disabled={deleting}
          >
            {deleting
              ? <Spinner size="small" />
              : <Text style={s.deleteLabel}>✕</Text>
            }
          </Pressable>
        </View>
      </View>

      {/* Delete confirmation: the shared DeleteConfirmModal, so the file modal
          and every other delete modal render from one component. */}
      <DeleteConfirmModal
        visible={confirmDelete}
        title="Delete file?"
        body={file.context === 'chat'
          ? 'It disappears from chat and from the team\'s files. Your team admin can still see it.'
          : undefined}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={handleDelete}
      />
    </>
  )
}

function makeStyles(colors: ReturnType<typeof useThemeColors>, flat?: boolean, last?: boolean) {
  return StyleSheet.create({
    row: flat ? {
      // Flat divider-row treatment — matches every other row in a flat list
      // (SubTeamLinkRow, HubProjectRow, etc.): no own border/background/
      // radius/margin, just a bottom hairline, since the containing Panel
      // already supplies the one bordered/backgrounded box around the list.
      flexDirection:    'row',
      alignItems:       'center',
      paddingVertical:  theme.space.s12,
      paddingHorizontal: theme.space.s16,
      borderBottomWidth: last ? 0 : 1,
      borderBottomColor: colors.border,
      gap:              theme.space.s12,
    } : {
      flexDirection:    'row',
      alignItems:       'center',
      // surfaceAlt (one step lighter than the containing panel's own surface
      // fill) so the row reads as a distinct raised chip — surface-on-surface
      // plus the old per-edge bevel border colors made rows blend into their
      // parent panel, leaving only the blue-tinted borderHighlight visible as
      // an untethered haze rather than a cohesive card.
      backgroundColor:  colors.surfaceAlt,
      borderRadius:     theme.radius.control,
      borderWidth:      1,
      borderColor:      colors.border,
      paddingVertical:  theme.space.s12,
      paddingHorizontal: theme.space.s16,
      marginBottom:     theme.space.s8,
      gap:              theme.space.s12,
    },
    icon:  { fontSize: 22 },
    info:  { flex: 1, gap: 2 },
    name:  { ...theme.type.bodyBold, color: colors.textHi },
    meta:  { ...theme.type.caption, color: colors.textMid },
    errorText: { ...theme.type.caption, color: colors.danger, marginTop: 2 },
    actions: { flexDirection: 'row', gap: theme.space.s8 },
    actionBtn: {
      width: 28,
      height: 28,
      borderRadius: theme.radius.tag,
      borderWidth: 1, backgroundColor: BUTTON_FILL,
      alignItems: 'center',
      justifyContent: 'center',
    },
    downloadBtn:  { borderColor: colors.border },
    deleteBtn:    { borderColor: colors.border },
    downloadLabel: { ...theme.type.bodyBold, color: colors.textMid },
    deleteLabel:   { fontFamily: theme.fonts.mono, fontSize: 12, color: colors.textMid },
    pressed:       { opacity: 0.6 },

  })
}
