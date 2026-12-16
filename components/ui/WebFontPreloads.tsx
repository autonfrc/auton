import React from 'react'
import { Platform } from 'react-native'
import Head from 'expo-router/head'
import { webFontPreloadHrefs } from '../../lib/webFonts'

// Preloads a page's fonts from its static HTML (web only); see lib/webFonts.ts.
export function WebFontPreloads({ set }: { set: 'login' | 'all' }) {
  if (Platform.OS !== 'web') return null
  return (
    <Head>
      {webFontPreloadHrefs(set).map(href => (
        <link key={href} rel="preload" href={href} as="font" type="font/woff2" crossOrigin="" />
      ))}
    </Head>
  )
}
