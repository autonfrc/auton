import { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, Text, TextInput, View } from 'react-native'
import { Redirect, router } from 'expo-router'
import { SOCIAL_ENABLED } from '../../lib/flags'
import { supabase } from '../../lib/supabase'
import { theme } from '../../lib/theme'
import { useThemeColors } from '../../lib/ThemeContext'
import { Button, Screen } from '../../components/ui'

type TeamRow = {
  team_number: number
  name: string
  city: string | null
  state_prov: string | null
  status: string
}

function Discover() {
  const colors = useThemeColors()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<TeamRow[]>([])
  const [loading, setLoading] = useState(false)
  const [searched, setSearched] = useState(false)

  const styles = makeStyles(colors)

  async function search() {
    const q = query.trim()
    if (!q) return
    setLoading(true)
    setSearched(true)
    setResults([])

    const num = parseInt(q, 10)
    let data: TeamRow[] | null = null

    if (!isNaN(num)) {
      // Exact team number match first
      const { data: exact } = await supabase
        .from('teams')
        .select('team_number, name, city, state_prov, status')
        .eq('team_number', num)
        .limit(1)
      if (exact && exact.length > 0) {
        data = exact as TeamRow[]
      }
    }

    if (!data || data.length === 0) {
      // Name search
      const { data: byName } = await supabase
        .from('teams')
        .select('team_number, name, city, state_prov, status')
        .ilike('name', `%${q}%`)
        .order('team_number')
        .limit(50)
      data = (byName ?? []) as TeamRow[]
    }

    setResults(data ?? [])
    setLoading(false)
  }

  return (
    <Screen>
      <View style={styles.container}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} style={styles.backBtn}>
            <Text style={styles.backLabel}>‹ Back</Text>
          </Pressable>
          <Text style={styles.title}>Discover Teams</Text>
        </View>

        <View style={styles.searchRow}>
          <TextInput
            style={styles.searchInput}
            value={query}
            onChangeText={setQuery}
            placeholder="Team number or name…"
            placeholderTextColor={colors.textLow}
            returnKeyType="search"
            onSubmitEditing={search}
            autoFocus
          />
          <Button label="Search" onPress={search} />
        </View>

        {loading && (
          <View style={styles.centered}>
            <ActivityIndicator size="large" color={colors.enabled} />
          </View>
        )}

        {!loading && searched && (
          <FlatList
            data={results}
            keyExtractor={(t) => String(t.team_number)}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            ListEmptyComponent={() => (
              <View style={styles.centered}>
                <Text style={styles.emptyText}>No teams found for "{query}"</Text>
                <Text style={styles.emptyHint}>Try a different name or team number.</Text>
              </View>
            )}
            ListHeaderComponent={
              results.length > 0 ? (
                <Text style={styles.countLabel}>
                  {results.length === 50 ? '50+ results' : `${results.length} ${results.length === 1 ? 'team' : 'teams'}`}
                </Text>
              ) : undefined
            }
            renderItem={({ item }) => (
              <Pressable
                style={({ pressed }) => [styles.teamRow, pressed && styles.teamRowPressed]}
                onPress={() => router.push(`/(app)/profile/${item.team_number}` as any)}
              >
                <View style={styles.teamLeft}>
                  <Text style={styles.teamNumber}>{item.team_number}</Text>
                  <Text style={styles.teamName}>{item.name}</Text>
                  {(item.city || item.state_prov) && (
                    <Text style={styles.teamLoc}>
                      {[item.city, item.state_prov].filter(Boolean).join(', ')}
                    </Text>
                  )}
                </View>
                <View style={styles.teamRight}>
                  {item.status === 'active' && (
                    <View style={styles.activeTag}>
                      <Text style={styles.activeTagText}>Auton</Text>
                    </View>
                  )}
                  <Text style={styles.chevron}>›</Text>
                </View>
              </Pressable>
            )}
            ItemSeparatorComponent={() => <View style={styles.separator} />}
          />
        )}

        {!searched && !loading && (
          <View style={styles.hintBox}>
            <Text style={styles.hintTitle}>Find any FRC team</Text>
            <Text style={styles.hintBody}>
              Search by team number (e.g. 254) or team name (e.g. "Cheesy Poofs").
              Teams on Auton show a green badge.
            </Text>
          </View>
        )}
      </View>
    </Screen>
  )
}

function makeStyles(colors: ReturnType<typeof useThemeColors>) {
  return {
    container: { flex: 1 },
    header: {
      height: 60,
      flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.space.s20,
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
    title: { ...theme.type.screenTitle, textTransform: 'uppercase' as const, color: colors.textHi },
    searchRow: {
      flexDirection: 'row' as const, gap: theme.space.s8, alignItems: 'center' as const,
      paddingHorizontal: theme.space.s24, marginBottom: theme.space.s16,
    },
    searchInput: {
      flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: theme.radius.sm,
      paddingHorizontal: theme.space.s16, paddingVertical: theme.space.s12,
      color: colors.textHi, backgroundColor: colors.surface,
      ...theme.type.body,
    },
    listContent: { paddingBottom: theme.space.s48 },
    centered: { padding: theme.space.s24, alignItems: 'center' as const, minHeight: 120, justifyContent: 'center' as const },
    emptyText: { ...theme.type.title, color: colors.textMid, marginBottom: theme.space.s8, textAlign: 'center' as const },
    emptyHint: { ...theme.type.caption, color: colors.textLow, textAlign: 'center' as const },
    countLabel: {
      ...theme.type.caption, color: colors.textLow, fontWeight: '600' as const,
      paddingHorizontal: theme.space.s24, paddingVertical: theme.space.s8,
    },
    teamRow: {
      flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const,
      paddingHorizontal: theme.space.s24, paddingVertical: theme.space.s12,
    },
    teamRowPressed: { backgroundColor: colors.surface },
    teamLeft: { flex: 1, marginRight: theme.space.s12 },
    teamNumber: {
      ...theme.type.caption, color: colors.textLow,
      fontFamily: theme.fonts.monoBold, marginBottom: 2,
    },
    teamName: { ...theme.type.bodyBold, color: colors.textHi, marginBottom: 2 },
    teamLoc: { ...theme.type.caption, color: colors.textMid },
    teamRight: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.space.s8 },
    activeTag: {
      paddingVertical: 2, paddingHorizontal: theme.space.s8,
      borderRadius: theme.radius.sm, borderWidth: 1,
      borderColor: colors.enabled, backgroundColor: colors.enabledDim,
    },
    activeTagText: { ...theme.type.caption, color: colors.enabled, fontWeight: '600' as const },
    chevron: { ...theme.type.body, color: colors.textLow, fontSize: 20 },
    separator: { height: 1, backgroundColor: colors.border, marginHorizontal: theme.space.s24 },
    hintBox: { padding: theme.space.s24 },
    hintTitle: { ...theme.type.title, color: colors.textMid, marginBottom: theme.space.s8 },
    hintBody: { ...theme.type.body, color: colors.textLow, lineHeight: 22 },
  }
}

// This screen's only in-app entry point was a search icon in feed.tsx's
// header — which is itself gated behind SOCIAL_ENABLED and redirects away
// when disabled, so discover.tsx was already unreachable through normal
// navigation. It had no gate of its own, though, so a direct URL or a future
// stray <Link> would still fully render a live team-search screen. Now
// closed the same way as feed.tsx and every board/* route. Confirmed
// (2026-08-07): with this gate in place and no other entry point anywhere
// in the app, Discover is a fully dormant Social feature — not a bug to
// "fix" by re-adding a nav path, just dead-until-Social-reopens by design.
export default !SOCIAL_ENABLED
  ? function DiscoverDisabled() { return <Redirect href="/home" /> }
  : Discover
