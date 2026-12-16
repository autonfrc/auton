import React from 'react'
import { View } from 'react-native'

// B18 (polish v2): when a button's content swaps (label -> spinner -> "✓
// SAVED", ▸ -> ▾), the new content fades and settles in over 140ms instead of
// popping. `k` identifies the content; a new value remounts the wrapper, which
// replays the CSS animation ([data-swap] in app/+html.tsx; reduced motion
// turns it off). The wrapper takes no space of its own.
export function SwapIn({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <View key={k} {...({ dataSet: { swap: '1' } } as object)} style={{ alignItems: 'center', justifyContent: 'center' }}>
      {children}
    </View>
  )
}
