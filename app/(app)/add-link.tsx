import { useState } from 'react'
import { titleInset } from '../../lib/pageHeader'
import { Pressable, Text, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useTeam } from '../../lib/useTeam'
import { theme } from '../../lib/theme'
import { useThemeColors } from '../../lib/ThemeContext'
import { Button, Input, Screen, Spinner } from '../../components/ui'

type TeamLink = { label: string; url: string }

export default function AddLink() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber } = useTeam()
  const colors = useThemeColors()

  const [url,   setUrl]   = useState('')
  const [label, setLabel] = useState('')
  const [urlError,   setUrlError]   = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  function validateUrl(raw: string): string | null {
    if (!raw.trim()) return 'URL is required'
    return null
  }

  async function handleSave() {
    const err = validateUrl(url)
    if (err) { setUrlError(err); return }

    if (!currentTeamNumber) return
    setSaving(true)
    setSaveError(null)

    // Load current links, append, save atomically
    const { data: team, error: loadErr } = await supabase
      .from('teams')
      .select('links')
      .eq('team_number', currentTeamNumber)
      .single()

    if (loadErr) { setSaveError(loadErr.message); setSaving(false); return }

    const existing: TeamLink[] = (team?.links as TeamLink[]) ?? []
    const updated = [...existing, { url: url.trim(), label: label.trim() || url.trim() }]

    const { error: saveErr } = await supabase
      .from('teams')
      .update({ links: updated })
      .eq('team_number', currentTeamNumber)

    setSaving(false)
    if (saveErr) { setSaveError(saveErr.message); return }
    router.back()
  }

  const s = makeStyles(colors)

  return (
    <Screen keyboard teamMode>
      <View style={s.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: width < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
          <Pressable onPress={() => router.back()} style={s.backBtn}>
            <Text style={s.backLabel}>‹ Cancel</Text>
          </Pressable>
          <Text style={[s.title, { paddingLeft: width < 768 ? 6 : 0 }]}>Add Link</Text>
        </View>
        {saving
          ? <Spinner size="small" style={s.saveIndicator} />
          : <Pressable onPress={handleSave} style={s.saveBtn}>
              <Text style={s.saveBtnLabel}>Save</Text>
            </Pressable>
        }
      </View>

      <View style={s.form}>
        <Input
          label="URL"
          value={url}
          onChangeText={(t) => { setUrl(t); setUrlError(null) }}
          error={urlError ?? undefined}
          placeholder="youtube.com  or  https://drive.google.com/…"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          autoFocus
        />

        <Input
          label="LABEL (OPTIONAL)"
          value={label}
          onChangeText={setLabel}
          placeholder="Team Drive, Robot CAD, Website…"
          containerStyle={s.inputGap}
          maxLength={60}
        />
        <Text style={s.hint}>Full links or short form (e.g. youtube.com) both work. Label defaults to the URL if left blank.</Text>

        {!!saveError && <Text style={s.saveError}>{saveError}</Text>}

        <Button
          label={saving ? 'Saving…' : 'Save Link'}
          onPress={handleSave}
          style={s.submitBtn}
        />
      </View>
    </Screen>
  )
}

function makeStyles(colors: ReturnType<typeof useThemeColors>) {
  return {
    header: {
      height:            60,
      flexDirection:     'row' as const,
      alignItems:        'center' as const,
      paddingHorizontal: theme.space.s24,
      borderBottomWidth: 1,
      borderColor:       colors.chromeLine,
      backgroundColor:   colors.panel,
      gap:               theme.space.s20,
    },
    backBtn: {
      flex:              1,
      paddingVertical:   theme.space.s4,
      paddingHorizontal: theme.space.s8,
      borderWidth:       1,
      borderRadius:      theme.radius.sm,
      borderColor:       colors.border,
    },
    backLabel:     { ...theme.type.caption, color: colors.textHi },
    title:         { ...theme.type.screenTitle, color: colors.textHi },
    saveIndicator: { flex: 1, alignItems: 'flex-end' as const },
    saveBtn: {
      flex:              1,
      alignItems:        'flex-end' as const,
      paddingVertical:   theme.space.s8,
      paddingHorizontal: theme.space.s4,
    },
    saveBtnLabel: { ...theme.type.bodyBold, color: colors.info },
    form: {
      padding: theme.space.s24,
    },
    inputGap:  { marginTop: theme.space.s16 },
    hint:      { ...theme.type.caption, color: colors.textLow, marginTop: theme.space.s8 },
    saveError: { ...theme.type.caption, color: colors.danger, marginTop: theme.space.s12 },
    submitBtn: { marginTop: theme.space.s32 },
  }
}
