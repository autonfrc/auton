import React from 'react'
import { View, Text, StyleSheet, ViewStyle, Platform, Pressable } from 'react-native'
import { theme } from '../../lib/theme'
import { MONO_LABEL } from '../../lib/fonts'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

// The one section label (owner, 2026-11-10): tick + Krypton caps label + rule,
// on every page (Team pages, Projects, project detail, Settings, Competition).
// Callers pass Title Case text ("Upcoming"); the caps are this component's, so
// screen readers still read words, not letters.
interface SectionLabelProps {
  /** Pass Title Case ("Upcoming"); shown in Krypton caps. */
  children: string
  /** Something before the tick, e.g. an expand chevron. */
  left?: React.ReactNode
  /** Makes the chevron, tick and label one button (an expandable section);
   *  the rule and `right` stay outside it. */
  onPress?: () => void
  expanded?: boolean
  /** Draw a 1px hairline rule extending right to fill remaining space. Default true. */
  rule?: boolean
  /** Control at the right end of the rule, e.g. the filter for the list below
   *  (a size="sm" SegmentedControl). Filters live here, not on a row of their own. */
  right?: React.ReactNode
  style?: ViewStyle
}

export function SectionLabel({ children, rule = true, right, left, onPress, expanded, style }: SectionLabelProps) {
  const head = (
    <>
      {left}
      <View style={[styles.tick, { backgroundColor: cv('var(--fg)', theme.colors.textHi) as any }]} />
      {/* Two lines, then "…" (owner, 2026-11-12): beside a right-hand control
          on a phone a one-line label shrank to "UNA…". */}
      <Text style={[styles.text, { color: cv('var(--muted)', theme.colors.textMid) as any }]} numberOfLines={2}>
        {children}
      </Text>
    </>
  )
  return (
    <View style={[styles.row, style]}>
      {onPress ? (
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          accessibilityState={expanded === undefined ? undefined : { expanded }}
          hitSlop={4}
          style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.s8, flexShrink: 1, minWidth: 0 }}
        >
          {head}
        </Pressable>
      ) : head}
      {rule && <View style={[styles.rule, { backgroundColor: cv('var(--border)', theme.colors.border) as any }]} />}
      {!rule && !!right && <View style={{ flex: 1 }} />}
      {!!right && <View style={{ flexShrink: 0 }}>{right}</View>}
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    // The heading wraps to two lines (then "…") and the rule narrows first;
    // when even one word of the heading would not fit beside the right-hand
    // control (a 360px phone), the control moves to the line below.
    flexWrap: 'wrap',
    rowGap: 6,
    gap: theme.space.s8,
    marginBottom: theme.space.s8,
    marginTop: theme.space.s4,
  },
  tick: {
    width: 2,
    height: 12,
    borderRadius: theme.radius.full,
  },
  text: {
    fontFamily: MONO_LABEL,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '500',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    flexShrink: 1,
    minWidth: 96,
  },
  rule: {
    flex: 1,
    minWidth: 8,
    height: 1,
  },
})
