import React from 'react'
import { View } from 'react-native'

// Wraps one row of a list so it can take part in the first-load stagger
// (lib/motion.ts useFirstReveal). The wrapper adds no layout of its own.
export function Reveal({ enter, i, children }: { enter: (i: number) => object; i: number; children: React.ReactNode }) {
  return <View {...enter(i)}>{children}</View>
}
