import React from 'react'

// Web: the SVG primitives components/ui/Icons.tsx uses, as plain DOM elements
// (Group 5, 2026-11-11). react-native-svg's web build added ~46 KB to the
// bundle to render these same tags. React DOM accepts the same camelCase SVG
// attributes (strokeWidth, strokeLinecap, stopColor, ...), so the icon code is
// unchanged; native keeps react-native-svg (svg.ts).
type P = Record<string, unknown> & { children?: React.ReactNode }
const el = (tag: string) => function SvgEl(props: P) { return React.createElement(tag, props) }

export function Svg({ children, style, ...rest }: P) {
  return React.createElement('svg', {
    xmlns: 'http://www.w3.org/2000/svg',
    ...rest,
    style: { display: 'block', flexShrink: 0, ...(style as object | undefined) },
  }, children)
}
export const Circle = el('circle')
export const Line = el('line')
export const Path = el('path')
export const Polyline = el('polyline')
export const Polygon = el('polygon')
export const Rect = el('rect')
export const Defs = el('defs')
export const LinearGradient = el('linearGradient')
export const Stop = el('stop')
