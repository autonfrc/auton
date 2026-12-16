// Layout by content type (owner, 2026-11-12; docs/design-system.md section 5).
//
//   DashGrid / DashCell  dashboards (Home, the Competition hub): a fluid
//                        12-column grid with fixed gutters and no width cap.
//                        Panels size to their content, tops aligned (owner,
//                        2026-12-03). A deliberately paired row (Home's Next
//                        Meeting + Notifications) passes `pair` on its cells:
//                        they share the taller one's height, and a Panel with
//                        `fill` gives the extra space to content (more rows,
//                        more names), never to empty space.
//   CardGrid             collections (Projects, Team Tools, Files, Build Logs,
//                        Competition's tiles): an auto-fill grid with cards from
//                        320px; a column is added as soon as another card fits.
//                        Cards size to their content, tops aligned.
//
// Lists and tables use DataTable (components/ui/DataTable.tsx); forms and text
// use PageContainer's `readable`. Web renders CSS grid on plain divs (RN Web's
// View drops grid properties); native stacks the children in one column.
import React from 'react'
import { Platform, View } from 'react-native'

const IS_WEB = Platform.OS === 'web'

export const GUTTER = 16
export const CARD_MIN = 320

export function DashGrid({ children }: { children: React.ReactNode }) {
  if (IS_WEB) {
    return React.createElement('div', {
      style: {
        display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
        gap: GUTTER, alignItems: 'start',
      },
    }, children)
  }
  return <View style={{ gap: GUTTER }}>{children}</View>
}

/** One cell of a DashGrid. span: 1-12 columns. `pair`: share the row's height. */
export function DashCell({ span = 12, pair = false, children }: { span?: number; pair?: boolean; children: React.ReactNode }) {
  if (IS_WEB) {
    return React.createElement('div', {
      style: { gridColumn: `span ${span}`, display: 'flex', flexDirection: 'column', minWidth: 0, alignSelf: pair ? 'stretch' : 'start' },
    }, children)
  }
  return <View>{children}</View>
}

/** align 'start' for cards that expand in place (Files' sections, Build Log
 *  entries), so opening one doesn't stretch its neighbours. */
export function CardGrid({ children, min = CARD_MIN, align = 'start' }: { children: React.ReactNode; min?: number; align?: 'stretch' | 'start' }) {
  if (IS_WEB) {
    return React.createElement('div', {
      style: {
        display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${min}px), 1fr))`,
        gap: GUTTER, alignItems: align,
      },
    }, children)
  }
  return <View style={{ gap: GUTTER }}>{children}</View>
}
