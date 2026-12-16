// The Competition hub's tool cards (owner, 2026-12-10; replaces the numbered
// "How Scouting Works" steps). Three tiers, ordered by how often a team uses
// them at an event, never as steps:
//   event   the big three (Scout, Match Day, Pick Board): large cards
//   more    the rest (Scouting Data, Pit Scout, Pit Data, Team Lookup,
//           Scouting Leaderboard): smaller cards, two across on a phone
//   setup   Match Form and Assignments, only for those who can use them:
//           recessed rows with an icon, visibly not the same as the cards
// Each card: its name, one sentence, and a live status line when it has one.
import React from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'
import { CAPS_LABEL, SANS } from '../../lib/fonts'
import { FileTextIcon, UsersIcon } from '../ui/Icons'

const IS_WEB = Platform.OS === 'web'
const FG = theme.colors.textHi
const MUTED = theme.colors.textMid

export type HubCard = {
  key: string
  title: string
  text: string
  status: string | null
  onPress: () => void
}

type Tier = 'event' | 'more' | 'setup'

/** Columns per tier at a given window width and card count. Never more
 *  columns than cards, so a tier with tools turned off (feature controls, 202)
 *  shares its row evenly instead of leaving an empty column. */
export function hubColumns(tier: Tier, width: number, n: number): number {
  const base = tier === 'event' ? (width >= 1024 ? 3 : 1)
    : tier === 'more' ? (width >= 1024 ? (n === 4 ? 4 : 3) : 2)
    : (width >= 768 ? 2 : 1)
  return Math.max(1, Math.min(base, n))
}

/** How many columns the last card spans so the last row has no gap (an odd
 *  last card on a phone spans the full width). */
export function lastSpan(cols: number, n: number): number {
  const rest = n % cols
  return rest === 0 ? 1 : cols - rest + 1
}

export function HubTools({ tier, cards, width, testID }: { tier: Tier; cards: HubCard[]; width: number; testID?: string }) {
  if (!cards.length) return null
  const cols = hubColumns(tier, width, cards.length)
  const span = lastSpan(cols, cards.length)
  const items = cards.map((c, i) => tier === 'setup'
    ? <SetupRow key={c.key} card={c} />
    : <ToolCard key={c.key} card={c} big={tier === 'event'} phone={width < 768} span={i === cards.length - 1 ? span : 1} />)
  if (IS_WEB) {
    return React.createElement('div', {
      'data-testid': testID,
      // Every card in a tier is the same height (gridAutoRows 1fr).
      style: { display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: tier === 'setup' ? undefined : '1fr', gap: tier === 'event' ? theme.space.s12 : theme.space.s8 },
    }, items)
  }
  return <View testID={testID} style={{ gap: theme.space.s8 }}>{items}</View>
}

function Status({ text, strong }: { text: string | null; strong: boolean }) {
  if (!text) return null
  return (
    <Text numberOfLines={1} style={{ ...CAPS_LABEL, marginTop: 'auto' as any, paddingTop: strong ? 12 : 8, color: cv(strong ? 'var(--fg)' : 'var(--muted)', strong ? FG : MUTED) as any }}>
      {text}
    </Text>
  )
}

function ToolCard({ card, big, phone, span = 1 }: { card: HubCard; big: boolean; phone: boolean; span?: number }) {
  const pad = big ? (phone ? 16 : 20) : (phone ? 12 : 14)
  const body = (
    <View style={{ padding: pad, flexGrow: 1, minWidth: 0 }}>
      <Text style={{ fontFamily: SANS, fontSize: big ? 18 : (phone ? 14 : 15), fontWeight: '600', letterSpacing: big ? -0.2 : 0, color: cv('var(--fg)', FG) as any }}>{card.title}</Text>
      <Text style={{ fontFamily: SANS, fontSize: big ? 14 : (phone ? 12 : 13), lineHeight: big ? 20 : (phone ? 17 : 18), marginTop: 4, color: cv('var(--muted)', MUTED) as any }}>{card.text}</Text>
      <Status text={card.status} strong={big} />
    </View>
  )
  const label = `${card.title}${card.status ? `, ${card.status}` : ''}`
  if (IS_WEB) {
    return React.createElement('div', {
      className: 'panel feat-card',
      role: 'link',
      tabIndex: 0,
      'aria-label': label,
      'data-testid': `hub-${card.key}`,
      onClick: card.onPress,
      onKeyDown: (e: { key: string; preventDefault: () => void }) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); card.onPress() } },
      style: { display: 'flex', flexDirection: 'column', minHeight: big && !phone ? 148 : undefined, minWidth: 0, gridColumn: span > 1 ? `span ${span}` : undefined },
    }, body)
  }
  return (
    <Pressable testID={`hub-${card.key}`} onPress={card.onPress} accessibilityRole="link" accessibilityLabel={label}
      style={({ pressed }) => ({
        backgroundColor: cv('var(--panel)', theme.colors.surface) as any, borderWidth: 1, borderRadius: theme.radius.panel,
        borderColor: cv('var(--border)', theme.colors.border) as any, opacity: pressed ? 0.72 : 1,
      })}>
      {body}
    </Pressable>
  )
}

// Setup: a recessed row (inset fill, icon on the left), so it never reads as
// one more tool card.
function SetupRow({ card }: { card: HubCard }) {
  const Icon = card.key === 'assign' ? UsersIcon : FileTextIcon
  const [hover, setHover] = React.useState(false)
  return (
    <Pressable testID={`hub-${card.key}`} onPress={card.onPress} accessibilityRole="link"
      accessibilityLabel={`${card.title}${card.status ? `, ${card.status}` : ''}`}
      onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 12, borderWidth: 1, borderRadius: theme.radius.control,
        backgroundColor: cv('var(--panel-inset)', theme.colors.inputBg) as any,
        borderColor: cv(hover ? 'var(--border-str)' : 'var(--border)', hover ? theme.colors.borderHighlight : theme.colors.border) as any,
        opacity: pressed ? 0.72 : 1,
      })}>
      <View style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: theme.radius.control,
        borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any, backgroundColor: cv('var(--panel-raised)', theme.colors.surfaceAlt) as any }}>
        <Icon size={16} color={MUTED} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{card.title}</Text>
        <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 18, marginTop: 2, color: cv('var(--muted)', MUTED) as any }}>{card.text}</Text>
        {!!card.status && <Text numberOfLines={1} style={{ ...CAPS_LABEL, marginTop: 6, color: cv('var(--fg)', FG) as any }}>{card.status}</Text>}
      </View>
    </Pressable>
  )
}
