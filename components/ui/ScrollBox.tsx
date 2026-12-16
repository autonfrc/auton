import React from 'react'
import { Platform, ScrollView } from 'react-native'

// A box on a page that scrolls its own content (owner, 2026-12-03: phones,
// iPhone Safari and the Home Screen app). Web: a plain vertical scroller that
// moves with one finger at once and keeps its overscroll to itself, so the
// page around it never moves; native: a nested ScrollView. Dialogs use
// ModalSheet's own body instead (one scroller per dialog), never this.
export function ScrollBox({ maxHeight, gap = 0, children, testID }: { maxHeight: number; gap?: number; children: React.ReactNode; testID?: string }) {
  if (Platform.OS === 'web') {
    return React.createElement('div', {
      'data-scroll-box': '1',
      'data-testid': testID,
      style: { maxHeight, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain', display: 'flex', flexDirection: 'column', gap },
    }, children)
  }
  return (
    <ScrollView style={{ maxHeight }} contentContainerStyle={{ gap }} nestedScrollEnabled showsVerticalScrollIndicator={false} testID={testID}>
      {children}
    </ScrollView>
  )
}
