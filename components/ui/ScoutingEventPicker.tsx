import { MONO_LABEL, SANS } from '../../lib/fonts'
import { ScrollBox } from './ScrollBox'
import { useEffect, useState } from 'react'
import { Platform, Pressable, Text, TextInput, View } from 'react-native'
import { supabase } from '../../lib/supabase'
import { theme } from '../../lib/theme'
import type { TBAEvent } from '../../lib/useActiveEvent'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { BUTTON_TEXT } from '../../lib/fonts'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const TEXT_LOW    = '#636C78'
const BORDER      = '#2C3540'
const SURFACE_ALT = '#262E37'
const LIVE        = '#58A6FF'

type SeasonEvent = TBAEvent & { event_code?: string }

type Props = {
  teamNumber: number | null
  value: TBAEvent | null
  onChange: (event: TBAEvent) => void
  label?: string
  /** Open on the search box (the page already shows the event, components/ui/EventChip). */
  startOpen?: boolean
  onCancel?: () => void
}

// Independent of the Competition hub's single globally-selected event — this
// searches every registered event for the season, not just the team's own,
// since a scouting assignment can target any team at any event. Changing the
// selection here never touches the global selected-event state elsewhere.
export function ScoutingEventPicker({ teamNumber, value, onChange, label = 'SCOUTING EVENT', startOpen, onCancel }: Props) {
  const [allEvents, setAllEvents] = useState<SeasonEvent[]>([])
  const [searching, setSearching] = useState(!!startOpen)
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!teamNumber) return
    let active = true
    supabase.functions.invoke('tba-season-events', {
      body: { team_number: teamNumber, year: new Date().getFullYear() },
    }).then(({ data }) => {
      if (active) setAllEvents((data?.events ?? []) as SeasonEvent[])
    }).catch(() => {})
    return () => { active = false }
  }, [teamNumber])

  const q = query.trim().toLowerCase()
  const results = q.length >= 2
    ? allEvents.filter(e =>
        e.name.toLowerCase().includes(q) || (e.event_code ?? '').toLowerCase().includes(q),
      ).slice(0, 20)
    : []

  return (
    <View style={{ gap: theme.space.s8 }}>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
        {label}
      </Text>
      {!searching ? (
        <Pressable
          onPress={() => setSearching(true)}
          style={{
            flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
            paddingVertical: theme.space.s8, paddingHorizontal: theme.space.s12,
            borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.control,
            backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
          }}
        >
          <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any, flexShrink: 1 }} numberOfLines={1}>
            {value ? (value.short_name || value.name) : 'Select an event…'}
          </Text>
          {/* A bordered chip, like every button (owner, 2026-11-19). */}
          <View style={{ paddingVertical: 4, paddingHorizontal: 10, borderWidth: 1, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL }}>
            <Text style={{ ...BUTTON_TEXT, fontSize: 11, color: cv('var(--fg)', FG) as any }}>
              {value ? 'CHANGE' : 'CHOOSE'}
            </Text>
          </View>
        </Pressable>
      ) : (
        <View style={{ gap: theme.space.s8 }}>
          <TextInput
            autoFocus
            value={query}
            onChangeText={setQuery}
            placeholder="Search events by name or code…"
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
            style={{
              fontFamily: SANS, fontSize: 14,
              backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
              borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
              borderRadius: theme.radius.control, color: cv('var(--fg)', FG) as any,
              padding: theme.space.s12,
              ...(IS_WEB ? { outline: 'none' } : null),
            }}
          />
          {q.length >= 2 && (
            <ScrollBox maxHeight={260} gap={theme.space.s4}>
              {results.length === 0 ? (
                <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>No matching events.</Text>
              ) : results.map(e => (
                <Pressable
                  key={e.key}
                  onPress={() => { onChange(e); setSearching(false); setQuery('') }}
                  style={{
                    paddingVertical: theme.space.s8, paddingHorizontal: theme.space.s12,
                    borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.control,
                    backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
                  }}
                >
                  <Text style={{ fontFamily: SANS, fontSize: 13, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any }} numberOfLines={1}>
                    {e.short_name || e.name}
                  </Text>
                  <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, marginTop: 2 }}>
                    {e.start_date}
                  </Text>
                </Pressable>
              ))}
            </ScrollBox>
          )}
          <Pressable onPress={() => { setSearching(false); setQuery(''); onCancel?.() }} style={{ alignSelf: 'flex-start', paddingVertical: theme.space.s4 }}>
            <Text style={{ textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--live)', LIVE) as any }}>Cancel search</Text>
          </Pressable>
        </View>
      )}
    </View>
  )
}
