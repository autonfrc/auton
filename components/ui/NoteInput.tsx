import { MONO_LABEL, SANS, BUTTON_TEXT } from '../../lib/fonts'
import React, { useEffect, useRef, useState } from 'react'
import { Platform, Pressable, Text, TextInput, View } from 'react-native'
import { theme } from '../../lib/theme'
import { SwapIn } from './SwapIn'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const TEXT_LOW    = '#636C78'
const BORDER      = '#2C3540'
const SURFACE_ALT = '#262E37'
const LIVE        = '#58A6FF'
const LIVE_40     = LIVE + '66'
const LIVE_10     = LIVE + '1A'
const DANGER      = '#CC3333'
const DANGER_40   = DANGER + '66'
const DANGER_10   = DANGER + '1A'

type NoteInputProps = {
  /** The currently-persisted value — used to pre-populate and to detect unsaved edits. */
  value: string
  onSave: (text: string) => void | Promise<void>
  /** External loading flag (e.g. the caller is also awaiting a broader save). */
  saving?: boolean
  placeholder?: string
  /**
   * When true, the input stretches to fill its parent's available height
   * (parent must provide a bounded height, e.g. a fixed-height Panel with
   * `bodyStyle={{ flex: 1 }}`) instead of the default fixed minHeight:44 box.
   * The textarea then scrolls internally once entered text exceeds that
   * height, and the SAVE chip stays pinned as a footer below it. Used where
   * a note field needs to occupy a specific budget of space (e.g. matching
   * another panel's height) rather than grow with its content.
   */
  fill?: boolean
  /** Minimum height when not `fill` — defaults to 44, callers with more room
   * (e.g. Ideas card notes) pass a larger value; the field never auto-shrinks
   * below it regardless of content. */
  minHeight?: number
  /** Grows past minHeight as content grows — native via onContentSizeChange,
   * web via CSS resize:vertical (user-draggable; browsers don't auto-grow a
   * textarea's height from JS without measuring scrollHeight on every
   * keystroke, so a manual drag handle is the web equivalent here). */
  autoExpand?: boolean
  /** Sanctioned exception (see CLAUDE.md) for the idea card's Notes field:
   * the SAVE chip always renders instead of hiding when clean — greyed
   * (opacity 0.4) and disabled while there's nothing to save, full-opacity
   * and enabled once dirty. Every other caller keeps the default
   * hide-when-clean behavior used by inline comment inputs. */
  alwaysShowChip?: boolean
}

// Shared note input + explicit SAVE chip. Never auto-saves on blur/debounce —
// see CLAUDE.md "Text note inputs use the shared NoteInput component."
export function NoteInput({ value, onSave, saving = false, placeholder = 'Add a note…', fill = false, minHeight = 44, autoExpand = false, alwaysShowChip = false }: NoteInputProps) {
  const [draft, setDraft] = useState(value)
  const [focused, setFocused] = useState(false)
  const [contentHeight, setContentHeight] = useState(minHeight)
  const [justSaved, setJustSaved] = useState(false)
  const [justFailed, setJustFailed] = useState(false)
  // Tracks the last value we synced FROM, so an external update (async initial
  // load, or the saved value catching up post-save) can repopulate the field
  // without clobbering an edit the user hasn't saved yet.
  const lastSyncedValue = useRef(value)
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (draft === lastSyncedValue.current) setDraft(value)
    lastSyncedValue.current = value
  }, [value])

  useEffect(() => () => { if (savedTimerRef.current) clearTimeout(savedTimerRef.current) }, [])

  function handleChange(text: string) {
    setDraft(text)
    if (justFailed) setJustFailed(false)
  }

  async function handleSave() {
    setJustFailed(false)
    try {
      await onSave(draft)
      setJustSaved(true)
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current)
      savedTimerRef.current = setTimeout(() => setJustSaved(false), 1000)
    } catch {
      setJustFailed(true)
    }
  }

  // Any real change is saveable, including clearing existing content down to
  // empty — draft !== value already excludes the empty→empty no-op case, so
  // no separate "must be non-empty" guard is needed.
  const isDirty = draft !== value
  // The chip is hidden entirely when idle by default (per CLAUDE.md: "chip
  // appears only when there's unsaved content") — an always-visible-but-
  // dimmed chip reads as "something here is disabled," visual noise for a
  // field with nothing to save. justSaved/justFailed keep the chip visible
  // briefly after a save completes even though draft has resynced to
  // === value. alwaysShowChip (idea card Notes only) opts out of the hide
  // and greys the chip instead — see the prop doc above.
  const isIdle = !saving && !justFailed && !justSaved && !isDirty
  const showChip = alwaysShowChip || !isIdle
  const chipIdleAndAlwaysShown = alwaysShowChip && isIdle

  const chipLabel = saving ? 'SAVING…' : justFailed ? 'RETRY' : justSaved ? 'SAVED ✓' : 'SAVE'
  // Neutral bordered chip (polish v2): a save button is not a live signal, so
  // never blue. RETRY is red-outlined; SAVED ✓ gets one success pulse (B8).
  const chipBorder = justFailed ? cv('var(--danger)', DANGER) : cv('var(--border-str)', theme.colors.borderHighlight)
  const chipBg = 'transparent'
  const chipColor = justFailed ? cv('var(--danger)', DANGER) : cv('var(--fg)', theme.colors.textHi)

  return (
    <View style={fill ? { flex: 1 } : undefined}>
      <View style={fill ? { flex: 1, position: 'relative' as const } : { position: 'relative' as const }}>
        <TextInput
          style={{
            // 16px: iOS zooms into any field smaller than that on focus.
            fontFamily: SANS, fontSize: 16,
            color: cv('var(--fg)', FG) as any,
            backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
            borderWidth: 1,
            // I1: --border-str at rest; white on focus.
            borderColor: (focused ? cv('var(--fg)', FG) : cv('var(--border-str)', theme.colors.borderHighlight)) as any,
            borderRadius: theme.radius.control,
            padding: 12, textAlignVertical: 'top' as const,
            ...(fill
              ? { flex: 1, minHeight }
              // Web: no JS-driven height at all when autoExpand — setting height
              // from onContentSizeChange fed back into another
              // onContentSizeChange call (the height change itself re-triggers
              // measurement on a web <textarea>), which was an infinite render
              // loop that crashed the page. resize:'vertical' below is the
              // actual web behavior for autoExpand; native has no such DOM
              // feedback loop so it can safely use the measured height.
              : { minHeight, ...(autoExpand && !IS_WEB ? { height: Math.max(minHeight, contentHeight) } : null) }),
            ...(IS_WEB
              ? { outline: 'none' as any, ...(fill ? { overflowY: 'auto' as any } : autoExpand ? { resize: 'vertical' as any } : null) }
              : null),
          }}
          value={draft}
          onChangeText={handleChange}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onContentSizeChange={autoExpand && !IS_WEB ? (e) => setContentHeight(e.nativeEvent.contentSize.height + 24) : undefined}
          placeholder={IS_WEB ? undefined : placeholder}
          placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
          multiline
        />
        {/* Placeholder overlay (web), hidden as soon as there's any text. Mona
            Sans like the typed text (type roles, 2026-11-15: placeholders are
            words people read). */}
        {IS_WEB && draft === '' && (
          <Text pointerEvents="none" style={{
            position: 'absolute' as const, top: 13, left: 13, right: 13,
            fontFamily: SANS, fontSize: 16,
            color: cv('var(--muted)', theme.colors.textMid) as any,
          }}>
            {placeholder}
          </Text>
        )}
      </View>
      {showChip && (
        <View style={{ flexDirection: 'row' as const, justifyContent: 'flex-end' as const, marginTop: 11, marginBottom: 11, flexShrink: 0 }}>
          <Pressable
            onPress={handleSave}
            disabled={saving || justSaved || chipIdleAndAlwaysShown}
            {...({ dataSet: justSaved ? { pulse: 'on' } : undefined } as object)}
            style={({ pressed }) => ({
              paddingVertical: 6, paddingHorizontal: 12,
              borderWidth: 1, borderRadius: theme.radius.control,
              borderColor: chipBorder as any,
              backgroundColor: chipBg as any,
              opacity: chipIdleAndAlwaysShown ? 0.4 : pressed ? 0.7 : 1,
            })}
          >
            <SwapIn k={chipLabel}>
              <Text style={{ ...BUTTON_TEXT, color: chipColor as any }}>
                {chipLabel}
              </Text>
            </SwapIn>
          </Pressable>
        </View>
      )}
    </View>
  )
}
