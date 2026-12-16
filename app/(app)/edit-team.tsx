import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { MONO_LABEL, SANS } from '../../lib/fonts'
import { useCallback, useState } from 'react'
import {
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useTeam } from '../../lib/useTeam'
import { accessOf, accessPending } from '../../lib/access'
import { guardContent, guardContentError } from '../../lib/contentGuard'
import { theme } from '../../lib/theme'
import { PageContainer, SectionLabel, Spinner } from '../../components/ui'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { PageTitle } from '../../components/ui/PageTitle'
import { cv } from '../../lib/cv'

// Exact keys teams.socials (migration 036) expects — case-sensitive.
const SOCIAL_PLATFORMS = ['Instagram', 'YouTube', 'X', 'Facebook', 'GitHub'] as const
type SocialPlatform = typeof SOCIAL_PLATFORMS[number]
const SOCIAL_PLACEHOLDERS: Record<SocialPlatform, string> = {
  Instagram: 'instagram.com/yourteam',
  YouTube:   'youtube.com/@yourteam',
  X:         'x.com/yourteam',
  Facebook:  'facebook.com/yourteam',
  GitHub:    'github.com/yourteam',
}
function isValidSocialUrl(v: string): boolean {
  return v.trim() === '' || /^(https?:\/\/)?[^\s]+\.[^\s]{2,}$/i.test(v.trim())
}
function normalizeSocialUrl(v: string): string {
  const t = v.trim()
  return /^https?:\/\//i.test(t) ? t : `https://${t}`
}

const IS_WEB = Platform.OS === 'web'
const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const SURFACE_ALT = '#262E37'
const TEXT_LOW    = '#636C78'
const LIVE        = '#58A6FF'
const LIVE_10     = LIVE + '1A'
const LIVE_40     = LIVE + '66'
const DANGER      = '#CC3333'
const DANGER_10   = DANGER + '18'

export default function EditTeam() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber, currentTeam, currentMembership, loading: teamLoading } = useTeam()
  const accessUnknown = accessPending(currentMembership, teamLoading)
  // The team profile is edited by adults: the team admin or a mentor (teams RLS, migration 148).
  const isAdmin = accessOf(currentMembership).isAdult

  const [bio, setBio]         = useState('')
  const [bioPlaceholder, setBioPlaceholder] = useState('Tell other teams about yours…')
  const [socials, setSocials] = useState<Record<string, string>>({})
  const [loading, setLoading]   = useState(false)
  const [saving, setSaving]     = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved]       = useState(false)
  // Edited since the last save: the back chevron/breadcrumb asks first.
  const [touched, setTouched]   = useState(false)

  const load = useCallback(async () => {
    if (!currentTeamNumber) return
    setLoading(true)
    const { data, error } = await supabase
      .from('teams')
      .select('bio, socials')
      .eq('team_number', currentTeamNumber)
      .maybeSingle()
    if (error) { setLoading(false); setSaveError(error.message); return }
    setSocials((data?.socials as Record<string, string> | null) ?? {})
    if (data?.bio) {
      setBio(data.bio)
    } else {
      // Suggest the AI-generated overview as a placeholder only — never as
      // the actual bio value. Setting it as real value meant hitting SAVE
      // for any unrelated field (socials, logo) silently persisted the AI
      // overview text into teams.bio, duplicating it with the Team Overview
      // panel on the profile page. A placeholder can't be saved by accident;
      // the admin must actually type or paste it in.
      const { data: overview } = await supabase
        .from('ai_team_overviews')
        .select('content')
        .eq('team_number', currentTeamNumber)
        .gt('expires_at', new Date().toISOString())
        .maybeSingle()
      if (overview?.content) setBioPlaceholder(overview.content)
    }
    setLoading(false)
  }, [currentTeamNumber])

  useFocusEffect(useCallback(() => { load() }, [load]))

  async function save() {
    if (!currentTeamNumber) return
    if (!(await guardContent(bio))) return
    for (const p of SOCIAL_PLATFORMS) {
      if (!isValidSocialUrl(socials[p] ?? '')) {
        setSaveError(`Enter a valid URL for ${p}, or leave it blank.`)
        return
      }
    }
    const cleanedSocials: Record<string, string> = {}
    for (const p of SOCIAL_PLATFORMS) {
      const v = (socials[p] ?? '').trim()
      if (v) cleanedSocials[p] = normalizeSocialUrl(v)
    }
    setSaving(true)
    setSaveError(null)
    setSaved(false)
    const { error } = await supabase
      .from('teams')
      .update({
        bio: bio.trim() || null,
        socials: Object.keys(cleanedSocials).length > 0 ? cleanedSocials : null,
      })
      .eq('team_number', currentTeamNumber)
    setSaving(false)
    if (error) { setSaveError(guardContentError(error) ? null : error.message); return }
    setSocials(cleanedSocials)
    setSaved(true)
    setTouched(false)
  }

  function done() {
    router.replace(`/(app)/profile/${currentTeamNumber}` as any)
  }

  const s = makeStyles()

  // isAdmin reads false until the membership arrives, so while it loads this
  // shell shows a spinner: a first load used to show the message to adults.
  if (accessUnknown) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        <View style={s.centered}>
          <Spinner size="large" />
        </View>
      </View>
    )
  }
  if (!isAdmin) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        <View style={s.centered}>
          <Text style={s.body}>Only team admins can edit the team profile.</Text>
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/(app)/settings'))} style={[s.chipBtn, s.mt]}>
            <Text style={s.chipBtnLabel}>GO BACK</Text>
          </Pressable>
        </View>
      </View>
    )
  }

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      <View style={s.header}>
        <View style={[s.headerText, { paddingLeft: titleInset(width) }]}>
          {/* Back (polish v2): breadcrumb "SETTINGS / TEAM / Team Profile",
              phone ‹ chevron to Settings > Team; asks before discarding edits. */}
          <PageTitle
            title="Team Profile"
            parent={{ label: 'Team', href: '/settings/team' }}
            confirmLeave={touched && !saving}
          />
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {/* A7/B8: SAVE -> SAVING… -> "✓ SAVED" with one pulse until the next edit. */}
          <Pressable
            onPress={save}
            disabled={saving}
            style={[s.chipBtn, s.saveChip, saving && { opacity: 0.6 }]}
            {...({ dataSet: saved && !touched ? { pulse: 'on' } : undefined } as object)}
          >
            <Text style={s.saveChipLabel}>{saving ? 'SAVING…' : saved && !touched ? '✓ SAVED' : 'SAVE'}</Text>
          </Pressable>
          <Pressable onPress={done} style={s.chipBtn}>
            <Text style={s.chipBtnLabel}>DONE</Text>
          </Pressable>
        </View>
      </View>

      {loading ? (
        <View style={s.centered}>
          <Spinner size="large" />
        </View>
      ) : (
        <PageContainer readable>

          {!!saveError && (
            <View style={[s.noticeCard, s.errorCard]}>
              <Text style={s.errorText}>{saveError}</Text>
            </View>
          )}
          {saved && (
            <View style={[s.noticeCard, s.savedCard]}>
              <Text style={s.savedText}>Changes saved.</Text>
            </View>
          )}

          <SectionLabel>Team Bio</SectionLabel>
          <TextInput
            style={[s.bioInput, IS_WEB && ({ outline: 'none' } as any)]}
            value={bio}
            onChangeText={(t) => { setBio(t); setTouched(true) }}
            placeholder={bioPlaceholder}
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
            multiline
            textAlignVertical="top"
          />

          <SectionLabel style={{ marginTop: theme.space.s24 }}>Social Links</SectionLabel>
          <View style={{ gap: theme.space.s12 }}>
            {SOCIAL_PLATFORMS.map((p) => (
              <View key={p}>
                <Text style={s.socialFieldLabel}>{p}</Text>
                <TextInput
                  style={[s.input, IS_WEB && ({ outline: 'none' } as any)]}
                  value={socials[p] ?? ''}
                  onChangeText={(t) => { setSocials((d) => ({ ...d, [p]: t })); setTouched(true) }}
                  placeholder={SOCIAL_PLACEHOLDERS[p]}
                  placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  maxLength={300}
                />
              </View>
            ))}
          </View>
        </PageContainer>
      )}
    </View>
  )
}

function makeStyles() {
  return {
    centered:  { flex: 1, justifyContent: 'center' as const, alignItems: 'center' as const, padding: theme.space.s24 },
    body:      { fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any, textAlign: 'center' as const },
    mt:        { marginTop: theme.space.s12 },

    chipBtn: {
      paddingVertical: 8, paddingHorizontal: 14, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
      borderColor: BUTTON_EDGE,
    },
    chipBtnLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },
    // Primary submit action — neutral bordered chip (border-str/fg), never a
    // blue fill (see CLAUDE.md's --live binding rule: SAVE is not a status signal).
    saveChip: { borderColor: cv('var(--border-str)', BORDER_STR) as any },
    saveChipLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--fg)', FG) as any },

    header: {
      height:            theme.layout.pageHeaderHeight,
      flexDirection:     'row' as const,
      alignItems:        'center' as const,
      justifyContent:    'space-between' as const,
      borderBottomWidth: 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
    },
    headerText: { flex: 1 },
    title:      { ...PAGE_TITLE },
    subtitle:   { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, marginTop: 2 },

    noticeCard: { borderWidth: 1, borderRadius: theme.radius.panel, padding: theme.space.s16, marginBottom: theme.space.s16 },
    errorCard: { borderColor: cv('var(--danger)', theme.colors.danger) as any },
    errorText: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any },
    savedCard: { borderColor: cv('var(--live-40)', LIVE_40) as any, backgroundColor: cv('var(--live-10)', LIVE_10) as any },
    savedText: { fontFamily: SANS, fontSize: 13, color: cv('var(--live)', LIVE) as any },

    input: {
      fontFamily: SANS, fontSize: 15,
      color:             cv('var(--fg)', FG) as any,
      backgroundColor:   cv('var(--panel-raised)', SURFACE_ALT) as any,
      borderWidth:       1,
      borderColor:       cv('var(--border-str)', theme.colors.borderHighlight) as any,
      borderRadius:      theme.radius.control,
      padding:           theme.space.s12,
      height: 44,
    },
    bioInput: {
      fontFamily: SANS, fontSize: 15,
      color:             cv('var(--fg)', FG) as any,
      backgroundColor:   cv('var(--panel-raised)', SURFACE_ALT) as any,
      borderWidth:       1,
      borderColor:       cv('var(--border-str)', theme.colors.borderHighlight) as any,
      borderRadius:      theme.radius.control,
      padding:           theme.space.s12,
      minHeight: 120,
    },
    socialFieldLabel: {
      fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5,
      color: cv('var(--muted)', MUTED) as any, marginBottom: 6,
    },
  }
}
