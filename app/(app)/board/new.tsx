import { useState } from 'react'
import { Image, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { Redirect, router } from 'expo-router'
import { SOCIAL_ENABLED } from '../../../lib/flags'
import { submitContent } from '../../../lib/submitContent'
import { pickImageFiles, uploadPostMedia } from '../../../lib/uploadMedia'
import { supabase } from '../../../lib/supabase'
import { theme } from '../../../lib/theme'
import { useThemeColors } from '../../../lib/ThemeContext'
import { Button, Card, Screen } from '../../../components/ui'

const BOARD_TAGS = ['Question', 'Discussion', 'Resource', 'Showcase', 'Strategy', 'Off-Topic']

function NewBoardPost() {
  const colors = useThemeColors()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [mediaFiles, setMediaFiles] = useState<File[]>([])
  const [mediaPreviewUrls, setMediaPreviewUrls] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [resources, setResources] = useState<{ message: string; line: string; chat: string } | null>(null)

  const styles = makeStyles(colors)

  function toggleTag(tag: string) {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag].slice(0, 3)
    )
  }

  async function pickImages() {
    const files = await pickImageFiles()
    if (!files.length) return
    setMediaFiles(files)
    setMediaPreviewUrls(files.map((f) => URL.createObjectURL(f)))
  }

  function removeImage(idx: number) {
    setMediaFiles((prev) => prev.filter((_, i) => i !== idx))
    setMediaPreviewUrls((prev) => prev.filter((_, i) => i !== idx))
  }

  async function submit() {
    const t = title.trim()
    if (!t) { setError('Title is required.'); return }
    setSubmitting(true)
    setError(null)

    let mediaUrls: string[] = []
    if (mediaFiles.length > 0) {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { setError('Not signed in.'); setSubmitting(false); return }
      // The Board is permanently disabled (SOCIAL_ENABLED). Photos belong to a
      // team since migration 152, and a Board post has none, so this refuses.
      const uploadResult = await uploadPostMedia(mediaFiles, user.id, null)
      if (uploadResult.error) { setError(uploadResult.error); setSubmitting(false); return }
      mediaUrls = uploadResult.paths
    }

    const data = await submitContent({
      type: 'board_post', title: t, body: body.trim() || null, tags: selectedTags, media: mediaUrls,
    })

    setSubmitting(false)

    if (data.error) { setError(data.error); return }

    if (data.resources) {
      setResources(data.resources)
      return
    }

    if (data.mod_status === 'removed') {
      setError(data.message ?? 'Content removed.')
      return
    }

    // Show pending message briefly, then go back
    router.back()
  }

  return (
    <Screen keyboard>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <Text style={styles.backLabel}>‹ Cancel</Text>
        </Pressable>
        <Text style={styles.title}>New Post</Text>
      </View>

      <ScrollView contentContainerStyle={styles.form} showsVerticalScrollIndicator={false}>
        <TextInput
          style={styles.titleInput}
          placeholder="Title"
          placeholderTextColor={colors.textLow}
          value={title}
          onChangeText={setTitle}
          maxLength={200}
        />

        <TextInput
          style={[styles.bodyInput]}
          placeholder="What's on your mind? (optional)"
          placeholderTextColor={colors.textLow}
          value={body}
          onChangeText={setBody}
          multiline
          numberOfLines={6}
          textAlignVertical="top"
          maxLength={5000}
        />

        <Text style={styles.fieldLabel}>Tags (up to 3)</Text>
        <View style={styles.tagGrid}>
          {BOARD_TAGS.map((tag) => (
            <Pressable
              key={tag}
              style={[styles.tagBtn, selectedTags.includes(tag) && styles.tagBtnActive]}
              onPress={() => toggleTag(tag)}
            >
              <Text style={[styles.tagBtnLabel, selectedTags.includes(tag) && styles.tagBtnLabelActive]}>
                {tag}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.fieldLabel}>Photos (up to 4)</Text>
        <View style={styles.mediaPicker}>
          <Pressable style={styles.addPhotoBtn} onPress={pickImages}>
            <Text style={styles.addPhotoBtnLabel}>+ Add Photos</Text>
          </Pressable>
          {mediaPreviewUrls.length > 0 && (
            <View style={styles.previewRow}>
              {mediaPreviewUrls.map((url, i) => (
                <Pressable key={i} style={styles.previewWrap} onPress={() => removeImage(i)}>
                  <Image source={{ uri: url }} style={styles.previewImg} />
                  <View style={styles.removeOverlay}><Text style={styles.removeLabel}>✕</Text></View>
                </Pressable>
              ))}
            </View>
          )}
        </View>

        <Text style={styles.guidelines}>
          By posting, you agree to the Community Guidelines. Keep it constructive and FRC-focused.
        </Text>

        {error && (
          <Card style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
          </Card>
        )}

        {resources && (
          <Card style={styles.resourceCard}>
            <Text style={styles.resourceTitle}>You're not alone.</Text>
            <Text style={styles.resourceBody}>{resources.message}</Text>
            <Text style={styles.resourceLine}>{resources.line}</Text>
            <Text style={styles.resourceLine}>{resources.chat}</Text>
            <Button
              label="Continue to post"
              variant="ghost"
              onPress={() => { setResources(null); router.back() }}
              style={styles.resourceBtn}
            />
          </Card>
        )}

        {!resources && (
          <Button
            label={submitting ? 'Posting...' : 'Post'}
            onPress={submit}
            style={styles.submitBtn}
          />
        )}
      </ScrollView>
    </Screen>
  )
}

function makeStyles(colors: ReturnType<typeof useThemeColors>) {
  return {
    header: {
      height: 60,
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: theme.space.s20,
      paddingHorizontal: theme.space.s24,
      borderBottomWidth: 1,
      borderColor: colors.chromeLine,
      backgroundColor: colors.panel,
    },
    backBtn: {
      paddingVertical:   theme.space.s4,
      paddingHorizontal: theme.space.s8,
      borderWidth:       1,
      borderRadius:      theme.radius.sm,
      borderColor:       colors.border,
    },
    backLabel: { ...theme.type.caption, color: colors.enabled },
    title: { ...theme.type.screenTitle, textTransform: 'uppercase' as const, color: colors.textHi, flex: 1 },
    form: { padding: theme.space.s24, paddingBottom: theme.space.s48 },
    titleInput: {
      ...theme.type.title,
      color: colors.textHi,
      borderBottomWidth: 1,
      borderColor: colors.border,
      paddingVertical: theme.space.s12,
      marginBottom: theme.space.s16,
    },
    bodyInput: {
      ...theme.type.body,
      color: colors.textHi,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: theme.radius.sm,
      backgroundColor: colors.surface,
      padding: theme.space.s12,
      minHeight: 120,
      marginBottom: theme.space.s16,
    },
    fieldLabel: {
      ...theme.type.caption,
      color: colors.textLow,
      fontWeight: '600' as const,
      textTransform: 'uppercase' as const,
      letterSpacing: 0.6,
      marginBottom: theme.space.s8,
    },
    tagGrid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: theme.space.s8, marginBottom: theme.space.s16 },
    tagBtn: {
      paddingVertical: theme.space.s8,
      paddingHorizontal: theme.space.s12,
      borderRadius: theme.radius.sm,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    tagBtnActive: { borderColor: colors.enabled, backgroundColor: colors.enabledDim },
    tagBtnLabel: { ...theme.type.caption, color: colors.textMid, fontWeight: '600' as const },
    tagBtnLabelActive: { color: colors.enabled },
    guidelines: { ...theme.type.caption, color: colors.textLow, lineHeight: 18, marginBottom: theme.space.s24 },
    mediaPicker: { marginBottom: theme.space.s16 },
    addPhotoBtn: {
      paddingVertical: theme.space.s8,
      paddingHorizontal: theme.space.s16,
      borderRadius: theme.radius.sm,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      alignSelf: 'flex-start' as const,
      marginBottom: theme.space.s12,
    },
    addPhotoBtnLabel: { ...theme.type.caption, color: colors.enabled, fontWeight: '700' as const },
    previewRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: theme.space.s8 },
    previewWrap: { width: 80, height: 80, borderRadius: theme.radius.sm, overflow: 'hidden' as const, position: 'relative' as const },
    previewImg: { width: 80, height: 80 },
    removeOverlay: {
      position: 'absolute' as const,
      top: 0, right: 0,
      backgroundColor: 'rgba(0,0,0,0.6)',
      width: 20, height: 20,
      alignItems: 'center' as const, justifyContent: 'center' as const,
    },
    removeLabel: { color: '#fff', fontSize: 11, fontWeight: '700' as const },
    errorCard: { marginBottom: theme.space.s16, borderColor: colors.danger },
    errorText: { ...theme.type.body, color: colors.danger },
    submitBtn: { marginTop: theme.space.s8 },
    // Resources (self-harm)
    resourceCard: { marginBottom: theme.space.s16, borderColor: colors.info },
    resourceTitle: { ...theme.type.bodyBold, color: colors.info, marginBottom: theme.space.s8 },
    resourceBody: { ...theme.type.body, color: colors.textMid, marginBottom: theme.space.s8 },
    resourceLine: { ...theme.type.bodyBold, color: colors.textHi, marginBottom: 4 },
    resourceBtn: { marginTop: theme.space.s12 },
  }
}

export default !SOCIAL_ENABLED
  ? function NewBoardPostDisabled() { return <Redirect href="/home" /> }
  : NewBoardPost
