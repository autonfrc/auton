// Lists and tables (owner, 2026-11-12; docs/design-system.md section 5, rule 3).
//
// Tables are for values people compare down a column (owner, 2026-11-12):
// Budget, the Hours leaderboard, Parents, Inventory and the like. Things read
// one at a time (meetings, scouting entries) stay as rows or cards.
//
// Desktop (web, 768px and wider): one full-width panel laid out as columns.
// Strict alignment: every column has a fixed width (one text column may be
// '1fr' and take the rest), the header and every row share the same tracks
// (CSS subgrid), text is left-aligned, `numeric` columns are right-aligned
// with tabular figures (render them with TABLE_NUM), every row has the same
// minimum height and padding, and cells don't wrap unless the column says so.
//
// Phone (below 768px) and native: stacked rows, never a sideways-scrolling
// table. The 'title' column(s) and 'badge' column(s) sit on the top line, the
// row's actions (normally its ⋯ menu) at the top right, and the 'detail'
// columns underneath as small "LABEL value" pairs.
import React from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { SkeletonBar } from './SkeletonBar'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const MONO = theme.fonts.mono
const MUTED = theme.colors.textMid
const BORDER = theme.colors.border

export type DataColumn<T> = {
  key: string
  /** Header text, Krypton caps (pass it in caps). Empty for an unlabelled column. */
  label: string
  /** CSS grid track: '1fr', 'minmax(180px, 2fr)', 'max-content', '120px'. */
  track: string
  align?: 'left' | 'right' | 'center'
  render: (row: T) => React.ReactNode
  /** Where the column goes in the stacked phone row. Default 'detail'. */
  phone?: 'title' | 'badge' | 'detail' | 'hidden'
  /** Label before the value in the phone detail line; defaults to `label`. */
  phoneLabel?: string
  /** Let this cell wrap (tag lists such as sub-teams). */
  wrap?: boolean
  /** A number or amount: right-aligned, header included. */
  numeric?: boolean
  /** Phone only (e.g. a tag that sits beside the title on desktop). */
  desktopHidden?: boolean
  /** Header tooltip (web), explaining what the column counts. */
  title?: string
}

// Which layout a cell is drawn in, so a cell can differ (a tag beside the
// title on desktop, on its own line on a phone).
const TableModeContext = React.createContext<'desktop' | 'phone'>('desktop')
export function useTableMode() { return React.useContext(TableModeContext) }

/** A row's main text: wraps to two lines, then ends with "…". */
export function TitleText({ children, style }: { children: React.ReactNode; style?: any }) {
  return <Text numberOfLines={2} style={[{ flexShrink: 1, minWidth: 0 }, style]}>{children}</Text>
}

type Props<T> = {
  columns: DataColumn<T>[]
  rows: T[]
  rowKey: (row: T) => string
  onRowPress?: (row: T) => void
  /** Desktop: the last column (buttons, ⋯ menu). */
  actions?: (row: T) => React.ReactNode
  /** Phone: top right of the stacked row. Defaults to `actions`. */
  phoneActions?: (row: T) => React.ReactNode
  loading?: boolean
  skeletonRows?: number
  /** Shown inside the panel when there are no rows and nothing is loading. */
  empty?: React.ReactNode
  /** Extra style for a row (a highlight, a dimmed row). */
  rowStyle?: (row: T) => Record<string, unknown> | undefined
  /** Stable id for tests and anchors. */
  nativeID?: string
  /** The row whose detail is open (an expandable list, e.g. Hours). */
  expandedKey?: string | null
  /** Several rows open at once (overrides expandedKey), e.g. the Scouting Leaderboard. */
  isExpanded?: (row: T) => boolean
  /** Desktop: shown in the header cell above the actions column (e.g. Expand all). */
  headerActions?: React.ReactNode
  /** Pressable rows are keyboard buttons (default). Set false when the actions column holds buttons. */
  rowIsButton?: boolean
  /** A row of controls at the top of the table, above the column headers (e.g. Expand all / Collapse all). */
  toolbar?: React.ReactNode
  /** Detail shown under the expanded row, full width. */
  renderExpanded?: (row: T) => React.ReactNode
  /** Rows sharing a key are shown under one full-width group header (rows must
   *  already be ordered by group). */
  groupOf?: (row: T) => { key: string; label: React.ReactNode }
  /** Width of the actions column. */
  actionsWidth?: number
  /** Minimum row height, the same for every row. */
  rowHeight?: number
}

/** Tabular figures for numbers in a table cell (aligned digits). */
export const TABLE_NUM = { fontVariant: ['tabular-nums'] as any }

export const TABLE_HEADER_TEXT = {
  fontFamily: MONO, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5,
  color: cv('var(--muted)', MUTED) as any,
}

export function DataTable<T>(props: Props<T>) {
  const { width } = useSsrSafeWindowDimensions()
  // The columns have fixed widths, so when they don't fit the space the table
  // has (an iPad, a narrow window), it shows compact rows instead of running
  // off the side. Measured after layout; estimated from the window before.
  const [measured, setMeasured] = React.useState<number | null>(null)
  const desktopCols = props.columns.filter(c => !c.desktopHidden)
  const needed = minTableWidth(desktopCols, props.actions ? (props.actionsWidth ?? 96) : 0)
  const avail = measured ?? (width - (width >= 768 ? 300 : 32))
  const phone = !IS_WEB || width < 768 || avail < needed
  return (
    <TableModeContext.Provider value={phone ? 'phone' : 'desktop'}>
      <View onLayout={(e) => { const w = Math.round(e.nativeEvent.layout.width); setMeasured(prev => (prev === w ? prev : w)) }}>
        {phone ? <StackedRows {...props} /> : <GridTable {...props} columns={desktopCols} />}
      </View>
    </TableModeContext.Provider>
  )
}

function stop(e: { stopPropagation?: () => void }) { e.stopPropagation?.() }

// The narrowest the columns can be: each column's fixed or minimum px width
// (a bare '1fr' counts 160), plus the actions column and the panel border.
function minTableWidth<T>(cols: DataColumn<T>[], actionsWidth: number): number {
  let w = actionsWidth + 2
  for (const c of cols) { const m = c.track.match(/(\d+)px/); w += m ? Number(m[1]) : 160 }
  return w
}

function alignOf<T>(c: DataColumn<T> | null): 'left' | 'right' | 'center' {
  return c?.align ?? (c?.numeric ? 'right' : 'left')
}

function GridTable<T>({ columns, rows, rowKey, onRowPress, actions, loading, skeletonRows = 3, empty, rowStyle, nativeID, expandedKey, isExpanded, headerActions, toolbar, renderExpanded, groupOf, actionsWidth = 96, rowHeight = 52, rowIsButton = true }: Props<T>) {
  const tracks = columns.map(c => c.track).concat(actions ? [`${actionsWidth}px`] : []).join(' ')
  const cellBase = (c: DataColumn<T> | null): React.CSSProperties => ({
    paddingTop: 10, paddingBottom: 10, paddingLeft: 16, paddingRight: 16,
    minWidth: 0, display: 'flex', alignItems: 'center',
    justifyContent: alignOf(c) === 'right' ? 'flex-end' : alignOf(c) === 'center' ? 'center' : 'flex-start',
    textAlign: alignOf(c),
    // Titles wrap (two lines, then "…"); other cells stay on one line. Nothing
    // ever spills into the next column.
    whiteSpace: c?.wrap || c?.phone === 'title' ? 'normal' : 'nowrap',
    overflow: 'hidden',
  })
  const rowBase: React.CSSProperties = {
    gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'subgrid', alignItems: 'stretch',
    minHeight: rowHeight, boxSizing: 'border-box',
  }
  const showSkeleton = !!loading && rows.length === 0
  const showEmpty = !loading && rows.length === 0 && empty != null

  const header = React.createElement('div', {
    key: 'h', style: { ...rowBase, borderBottom: '1px solid var(--border)', background: 'var(--bg-40)' },
  },
    ...columns.map(c => React.createElement('div', { key: c.key, style: cellBase(c), title: c.title },
      <Text style={TABLE_HEADER_TEXT} numberOfLines={1}>{c.label}</Text>)),
    ...(actions ? [React.createElement('div', { key: '_a', style: { ...cellBase(null), justifyContent: 'flex-end', gap: 8, paddingTop: 6, paddingBottom: 6 } }, headerActions ?? null)] : []),
  )

  const body = showSkeleton
    ? Array.from({ length: skeletonRows }, (_, i) => React.createElement('div', {
        key: `sk${i}`, style: { ...rowBase, borderBottom: i < skeletonRows - 1 ? '1px solid var(--border)' : undefined },
      },
        ...columns.map((c, j) => React.createElement('div', { key: c.key, style: cellBase(c) },
          <SkeletonBar height={12} width={j === 0 ? '70%' : '50%'} />)),
        ...(actions ? [React.createElement('div', { key: '_a', style: cellBase(null) })] : []),
      ))
    : rows.flatMap((r, i) => {
        const open = !!renderExpanded && (isExpanded ? isExpanded(r) : expandedKey === rowKey(r))
        const last = i === rows.length - 1
        const row = React.createElement('div', {
          key: rowKey(r),
          className: onRowPress ? 'act-row' : undefined,
          onClick: onRowPress ? () => onRowPress(r) : undefined,
          // A pressable row is a keyboard button (axe, 2026-11-24): role, focus,
          // Enter/Space; aria-expanded only goes with the role. A table whose
          // actions column holds real buttons sets rowIsButton={false}.
          ...(onRowPress && rowIsButton ? {
            role: 'button', tabIndex: 0,
            onKeyDown: (e: { key: string; preventDefault: () => void }) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowPress(r) } },
            'aria-expanded': renderExpanded ? open : undefined,
          } : null),
          style: {
            ...rowBase,
            borderBottom: !last || open ? '1px solid var(--border)' : undefined,
            cursor: onRowPress ? 'pointer' : 'default',
            ...(rowStyle?.(r) ?? {}),
          },
        },
          ...columns.map(c => React.createElement('div', { key: c.key, style: cellBase(c) }, c.render(r))),
          ...(actions ? [React.createElement('div', { key: '_a', style: { ...cellBase(null), justifyContent: 'flex-end', gap: 8 }, onClick: stop }, actions(r))] : []),
        )
        if (!open) return [row]
        return [row, React.createElement('div', {
          key: rowKey(r) + ':open',
          style: { gridColumn: '1 / -1', minWidth: 0, borderBottom: last ? undefined : '1px solid var(--border)' },
        }, renderExpanded!(r))]
      })

  const bar = toolbar ? React.createElement('div', {
    key: 'tb', style: { gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: '1px solid var(--border)', background: 'var(--bg-40)' },
  }, toolbar) : null

  return React.createElement('div', {
    id: nativeID,
    className: 'panel',
    style: { display: 'grid', gridTemplateColumns: tracks, overflow: 'hidden' },
  },
    bar,
    header,
    ...(showEmpty ? [React.createElement('div', { key: 'e', style: { gridColumn: '1 / -1' } }, empty)] : withGroups(body)),
  )

  // Group headers: a full-width row before each group's first row.
  function withGroups(nodes: React.ReactNode[]): React.ReactNode[] {
    if (!groupOf || showSkeleton) return nodes
    const out: React.ReactNode[] = []
    let last: string | null = null
    let ri = 0
    for (const node of nodes) {
      const el = node as React.ReactElement
      const isDetail = typeof el?.key === 'string' && el.key.endsWith(':open')
      if (!isDetail) {
        const g = groupOf(rows[ri])
        if (g.key !== last) {
          out.push(React.createElement('div', {
            key: 'g:' + g.key,
            style: { gridColumn: '1 / -1', padding: '8px 16px', background: 'var(--bg-40)', borderBottom: '1px solid var(--border)', borderTop: last === null ? undefined : '1px solid var(--border)' },
          }, g.label))
          last = g.key
        }
        ri++
      }
      out.push(node)
    }
    return out
  }
}

function StackedRows<T>({ columns, rows, rowKey, onRowPress, actions, phoneActions, loading, skeletonRows = 3, empty, rowStyle, nativeID, expandedKey, isExpanded, toolbar, renderExpanded, groupOf }: Props<T>) {
  const titles = columns.filter(c => c.phone === 'title')
  const badges = columns.filter(c => c.phone === 'badge')
  const details = columns.filter(c => !c.phone || c.phone === 'detail')
  const act = phoneActions ?? actions
  const showSkeleton = !!loading && rows.length === 0
  const showEmpty = !loading && rows.length === 0 && empty != null
  const panel = {
    backgroundColor: cv('var(--panel)', theme.colors.surface) as any,
    borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.panel, overflow: 'hidden' as const,
  }
  return (
    <View nativeID={nativeID} style={panel}>
      {!!toolbar && (
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any }}>
          {toolbar}
        </View>
      )}
      {showEmpty && empty}
      {showSkeleton && Array.from({ length: skeletonRows }, (_, i) => (
        <View key={`sk${i}`} style={{ padding: 14, gap: 8, borderBottomWidth: i < skeletonRows - 1 ? 1 : 0, borderBottomColor: cv('var(--border)', BORDER) as any }}>
          <SkeletonBar height={14} width="55%" />
          <SkeletonBar height={10} width="80%" />
        </View>
      ))}
      {!showSkeleton && rows.map((r, i) => {
        const inner = (
          <>
            {/* The actions sit in a fixed right column that text never enters;
                tags go on their own line under the title. */}
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                {titles.map(c => <View key={c.key} style={{ minWidth: 0, maxWidth: '100%' }}>{c.render(r)}</View>)}
                {badges.length > 0 && (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    {badges.map(c => <React.Fragment key={c.key}>{c.render(r)}</React.Fragment>)}
                  </View>
                )}
              </View>
              {act && <View onStartShouldSetResponder={() => true} style={{ flexShrink: 0, minWidth: 44, alignItems: 'flex-end' }}>{act(r)}</View>}
            </View>
            {details.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 6, marginTop: 8 }}>
                {details.map(c => (
                  <View key={c.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%', minWidth: 0, flexShrink: 1 }}>
                    {!!(c.phoneLabel ?? c.label) && (
                      <Text style={{ ...TABLE_HEADER_TEXT, fontSize: 11 }}>{c.phoneLabel ?? c.label}</Text>
                    )}
                    <View style={{ flexShrink: 1, minWidth: 0 }}>{c.render(r)}</View>
                  </View>
                ))}
              </View>
            )}
          </>
        )
        const style = [{
          paddingHorizontal: 14, paddingVertical: 12,
          borderBottomWidth: i < rows.length - 1 ? 1 : 0, borderBottomColor: cv('var(--border)', BORDER) as any,
        }, rowStyle?.(r) as any]
        const open = !!renderExpanded && (isExpanded ? isExpanded(r) : expandedKey === rowKey(r))
        const g = groupOf?.(r)
        const prevG = groupOf && i > 0 ? groupOf(rows[i - 1]) : null
        const groupHead = g && (!prevG || prevG.key !== g.key) ? (
          <View style={{ paddingHorizontal: 14, paddingVertical: 8, backgroundColor: cv('var(--bg-40)', 'rgba(26,29,35,0.4)') as any, borderBottomWidth: 1, borderTopWidth: i > 0 ? 1 : 0, borderColor: cv('var(--border)', BORDER) as any }}>
            {g.label}
          </View>
        ) : null
        const rowEl = onRowPress
          ? <Pressable onPress={() => onRowPress(r)} style={style}>{inner}</Pressable>
          : <View style={style}>{inner}</View>
        return (
          <React.Fragment key={rowKey(r)}>
            {groupHead}
            {rowEl}
            {open && (
              <View style={{ borderTopWidth: 1, borderBottomWidth: i < rows.length - 1 ? 1 : 0, borderColor: cv('var(--border)', BORDER) as any }}>
                {renderExpanded!(r)}
              </View>
            )}
          </React.Fragment>
        )
      })}
    </View>
  )
}
