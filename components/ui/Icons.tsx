import { useState } from 'react'
import { View, LayoutChangeEvent } from 'react-native'
import { Svg, Circle, Line, Path, Polyline, Polygon, Rect, Defs, LinearGradient, Stop } from './svg'

const SW = '1.75'  // the one stroke weight (C12): 1.75 per 24px; icons on another viewBox scale it

// ── Existing icons ────────────────────────────────────────────────────────────

export function SearchIcon({ size = 22, color = '#ffffff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="10.5" cy="10.5" r="6" stroke={color} strokeWidth={SW} />
      <Line x1="15" y1="15" x2="21" y2="21" stroke={color} strokeWidth={SW} strokeLinecap="round" />
    </Svg>
  )
}

export function BellIcon({ size = 22, color = '#ffffff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M6 10a6 6 0 0 1 12 0v3l2 2v1H4v-1l2-2v-3Z" stroke={color} strokeWidth={SW} strokeLinejoin="round" />
      <Path d="M10 19a2 2 0 0 0 4 0" stroke={color} strokeWidth={SW} strokeLinecap="round" />
    </Svg>
  )
}

export function ChatIcon({ size = 14, color = '#888' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M4 4h16v13H7l-4 3V4Z" stroke={color} strokeWidth={SW} strokeLinejoin="round" />
    </Svg>
  )
}

// ── Nav icons ─────────────────────────────────────────────────────────────────

export function PersonIcon({ size = 18, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="12" cy="8" r="4" stroke={color} strokeWidth={SW} />
      <Path d="M4 20c0-4.4 3.6-8 8-8s8 3.6 8 8" stroke={color} strokeWidth={SW} strokeLinecap="round" />
    </Svg>
  )
}

export function MessageSquareIcon({ size = 18, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" stroke={color} strokeWidth={SW} strokeLinejoin="round" />
    </Svg>
  )
}

export function LightbulbIcon({ size = 18, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M9 18h6M10 22h4M12 2a7 7 0 0 1 5 11.9V17H7v-3.1A7 7 0 0 1 12 2z" stroke={color} strokeWidth={SW} strokeLinejoin="round" />
    </Svg>
  )
}

export function TrophyIcon({ size = 18, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M8 21h8M12 17v4M7 4v9a5 5 0 0 0 10 0V4H7z" stroke={color} strokeWidth={SW} strokeLinejoin="round" />
      <Path d="M17 4h3v2a3 3 0 0 1-3 3M7 4H4v2a3 3 0 0 0 3 3" stroke={color} strokeWidth={SW} strokeLinejoin="round" />
    </Svg>
  )
}

export function GearIcon({ size = 18, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="12" cy="12" r="3" stroke={color} strokeWidth={SW} />
      <Path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" stroke={color} strokeWidth={SW} />
    </Svg>
  )
}

// Projects nav item. The set had no folder or grid icon before this — the two
// nearest existing icons are both already spoken for (FileTextIcon = a single
// document, BookOpenIcon = Build Log), so reusing either would have collided
// semantically. Same 24x24 viewBox / SW stroke as every other nav icon.
export function FolderIcon({ size = 18, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"
        stroke={color}
        strokeWidth={SW}
        strokeLinejoin="round"
      />
    </Svg>
  )
}

// ── Access bar icons ───────────────────────────────────────────────────────────

export function CalendarIcon({ size = 16, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="3" y="4" width="18" height="18" rx="2" ry="2" stroke={color} strokeWidth={SW} />
      <Line x1="16" y1="2" x2="16" y2="6" stroke={color} strokeWidth={SW} strokeLinecap="round" />
      <Line x1="8" y1="2" x2="8" y2="6" stroke={color} strokeWidth={SW} strokeLinecap="round" />
      <Line x1="3" y1="10" x2="21" y2="10" stroke={color} strokeWidth={SW} />
    </Svg>
  )
}

export function ClockIcon({ size = 16, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="12" cy="12" r="10" stroke={color} strokeWidth={SW} />
      <Polyline points="12 6 12 12 16 14" stroke={color} strokeWidth={SW} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  )
}

export function UsersIcon({ size = 16, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" stroke={color} strokeWidth={SW} strokeLinecap="round" />
      <Circle cx="9" cy="7" r="4" stroke={color} strokeWidth={SW} />
      <Path d="M23 21v-2a4 4 0 0 0-3-3.87" stroke={color} strokeWidth={SW} strokeLinecap="round" />
      <Path d="M16 3.13a4 4 0 0 1 0 7.75" stroke={color} strokeWidth={SW} strokeLinecap="round" />
    </Svg>
  )
}

export function FileTextIcon({ size = 16, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" stroke={color} strokeWidth={SW} strokeLinejoin="round" />
      <Polyline points="14 2 14 8 20 8" stroke={color} strokeWidth={SW} strokeLinejoin="round" />
      <Line x1="16" y1="13" x2="8" y2="13" stroke={color} strokeWidth={SW} strokeLinecap="round" />
      <Line x1="16" y1="17" x2="8" y2="17" stroke={color} strokeWidth={SW} strokeLinecap="round" />
    </Svg>
  )
}

// ── Activity type icons ───────────────────────────────────────────────────────

export function MegaphoneIcon({ size = 14, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M3 11v2a6 6 0 0 0 6 6h1M18 4l3 2v12l-3 2V4zM3 11h15v2H3z" stroke={color} strokeWidth={SW} strokeLinejoin="round" />
    </Svg>
  )
}

export function UploadIcon({ size = 14, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" stroke={color} strokeWidth={SW} strokeLinecap="round" />
      <Polyline points="17 8 12 3 7 8" stroke={color} strokeWidth={SW} strokeLinecap="round" strokeLinejoin="round" />
      <Line x1="12" y1="3" x2="12" y2="15" stroke={color} strokeWidth={SW} strokeLinecap="round" />
    </Svg>
  )
}

export function BookOpenIcon({ size = 14, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" stroke={color} strokeWidth={SW} strokeLinejoin="round" />
      <Path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" stroke={color} strokeWidth={SW} strokeLinejoin="round" />
    </Svg>
  )
}

export function MapPinIcon({ size = 13, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0z" stroke={color} strokeWidth={SW} />
      <Circle cx="12" cy="10" r="3" stroke={color} strokeWidth={SW} />
    </Svg>
  )
}

export function ArrowUpRightIcon({ size = 14, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line x1="7" y1="17" x2="17" y2="7" stroke={color} strokeWidth={SW} strokeLinecap="round" />
      <Polyline points="7 7 17 7 17 17" stroke={color} strokeWidth={SW} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  )
}

export function BookmarkIcon({ size = 14, color = '#fff', filled = false }: { size?: number; color?: string; filled?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? color : 'none'}>
      <Path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z" stroke={color} strokeWidth={SW} strokeLinejoin="round" />
    </Svg>
  )
}

// ── Social link icons (monochrome, deliberately low-fidelity — small
// greyed-out utility links, not brand marks that need pixel accuracy) ──────────

export function InstagramIcon({ size = 14, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="3" y="3" width="18" height="18" rx="5" stroke={color} strokeWidth={SW} />
      <Circle cx="12" cy="12" r="4.2" stroke={color} strokeWidth={SW} />
      <Circle cx="17.2" cy="6.8" r="1.1" fill={color} />
    </Svg>
  )
}

export function YouTubeIcon({ size = 14, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="2.5" y="5.5" width="19" height="13" rx="3.5" stroke={color} strokeWidth={SW} />
      <Polygon points="10.5 9 10.5 15 15.5 12" fill={color} />
    </Svg>
  )
}

export function XIcon({ size = 14, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line x1="5" y1="5" x2="19" y2="19" stroke={color} strokeWidth={SW} strokeLinecap="round" />
      <Line x1="19" y1="5" x2="5" y2="19" stroke={color} strokeWidth={SW} strokeLinecap="round" />
    </Svg>
  )
}

export function FacebookIcon({ size = 14, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="3" y="3" width="18" height="18" rx="4" stroke={color} strokeWidth={SW} />
      <Path d="M14 20v-6h2l.5-3H14V9.5c0-.9.3-1.5 1.6-1.5H16.5V5.3c-.3 0-1.2-.1-2.2-.1-2.2 0-3.7 1.3-3.7 3.8V11H8.5v3H10.6v6" stroke={color} strokeWidth={SW} strokeLinejoin="round" strokeLinecap="round" />
    </Svg>
  )
}

export function GitHubIcon({ size = 14, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="12" cy="12" r="9" stroke={color} strokeWidth={SW} />
      <Path d="M9 17c-2 .6-2-1-3-1.2M15.5 18v-2.1c0-.6.2-1 .5-1.4-1.7-.2-3.5-.9-3.5-3.8 0-.9.3-1.6.8-2.1-.1-.2-.4-1.1.1-2.2 0 0 .7-.2 2.1.8a7 7 0 0 1 3.8 0c1.4-1 2.1-.8 2.1-.8.5 1.1.2 2 .1 2.2.5.5.8 1.2.8 2.1 0 2.9-1.8 3.6-3.5 3.8.3.3.5.8.5 1.5v2.2" stroke={color} strokeWidth={SW} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  )
}

// ── Sparkline ─────────────────────────────────────────────────────────────────

export function Sparkline({
  data, color, width, height = 32, id = 'sp',
}: {
  data: number[]; color: string; width?: number; height?: number; id?: string
}) {
  // When no fixed width is given, fill the container's actual rendered width
  // instead — measured via onLayout (fires on native layout AND on web
  // resize, since RN Web's onLayout is backed by a ResizeObserver), so the
  // strip scales continuously as the window resizes instead of breaking at
  // in-between viewport sizes. Falls back to 80 before the first measurement.
  const [measuredWidth, setMeasuredWidth] = useState(width ?? 80)

  if (data.length < 2) return null

  const w = width ?? measuredWidth
  const pad = 3
  const min = Math.min(...data)
  const max = Math.max(...data)
  const range = max - min || 1

  const pts = data.map((v, i) => ({
    x: pad + (i / (data.length - 1)) * (w - pad * 2),
    y: height - pad - ((v - min) / range) * (height - pad * 2),
  }))

  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ')
  const area = `${line} L${pts[pts.length - 1].x.toFixed(2)} ${height - pad} L${pts[0].x.toFixed(2)} ${height - pad} Z`
  const last = pts[pts.length - 1]
  const gradId = `sgf-${id}`

  function handleLayout(e: LayoutChangeEvent) {
    const lw = e.nativeEvent.layout.width
    if (lw > 0 && Math.abs(lw - measuredWidth) > 1) setMeasuredWidth(lw)
  }

  return (
    <View
      style={width ? undefined : { flex: 1, minWidth: 0 }}
      onLayout={width ? undefined : handleLayout}
    >
      <Svg
        width={w}
        height={height}
        viewBox={`0 0 ${w} ${height}`}
        // WebKit (Safari, iPad) collapses this to 0 computed width when it sits
        // in a flex row alongside a flex-growing sibling (e.g. the stat cell's
        // value/delta block) — an SVG replaced element with no explicit CSS box
        // gets a 0 intrinsic size in WebKit's flex algorithm, unlike Chromium.
        // An explicit pixel style (not just the SVG width/height attrs, and
        // not a CSS percentage) pins the box regardless of whether w is a
        // fixed prop or a measured value.
        style={{ width: w, height, flexShrink: 0 }}
      >
        <Defs>
          <LinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={color} stopOpacity={0.13} />
            <Stop offset="100%" stopColor={color} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Path d={area} fill={`url(#${gradId})`} />
        <Path d={line} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
        <Circle cx={last.x} cy={last.y} r={2} fill={color} />
      </Svg>
    </View>
  )
}

// ── Eye / Eye-off (reveal-value toggles, e.g. join codes) ──────────────────────

export function EyeIcon({ size = 16, color = '#888' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z" stroke={color} strokeWidth={SW} strokeLinejoin="round" />
      <Circle cx="12" cy="12" r="3" stroke={color} strokeWidth={SW} />
    </Svg>
  )
}

export function EyeOffIcon({ size = 16, color = '#888' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M3 3l18 18" stroke={color} strokeWidth={SW} strokeLinecap="round" />
      <Path d="M10.6 5.2A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17.9 17.9 0 0 1-3.6 4.4M6.6 6.6C4 8.3 2 12 2 12s3.6 7 10 7a10 10 0 0 0 3.2-.5" stroke={color} strokeWidth={SW} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M9.5 10a3 3 0 0 0 4.2 4.2" stroke={color} strokeWidth={SW} strokeLinecap="round" />
    </Svg>
  )
}

// Back chevron (polish v2): replaces the ☰ menu button on a phone on child
// screens. Same 24x24 viewBox and SW stroke as every other icon in this set.
export function ChevronLeftIcon({ size = 22, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M15 18l-6-6 6-6" stroke={color} strokeWidth={SW} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  )
}
