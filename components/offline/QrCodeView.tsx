import React, { useMemo } from 'react'
import { View } from 'react-native'
import qrcode from 'qrcode-generator'
import { Svg, Path, Rect } from '../ui/svg'
import { theme } from '../../lib/theme'

// One QR code (lib/offline/qr.ts texts), drawn as a single SVG path on white
// with the standard quiet zone, so a phone camera reads it off a screen.
export function QrCodeView({ text, size = 300 }: { text: string; size?: number }) {
  const { d, n } = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(text, 'Alphanumeric')
    qr.make()
    const count = qr.getModuleCount()
    let path = ''
    for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (qr.isDark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`
    return { d: path, n: count + 8 }
  }, [text])
  return (
    <View style={{ width: size, height: size, borderRadius: theme.radius.control, overflow: 'hidden', backgroundColor: '#FFFFFF' }}>
      <Svg width={size} height={size} viewBox={`0 0 ${n} ${n}`} {...({ shapeRendering: 'crispEdges' } as object)}>
        <Rect x={0} y={0} width={n} height={n} fill="#FFFFFF" />
        <Path d={d} fill="#000000" />
      </Svg>
    </View>
  )
}
