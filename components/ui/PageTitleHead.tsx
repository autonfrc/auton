import React from 'react'
import Head from 'expo-router/head'
import { Stack } from 'expo-router'

// A page's own title (owner, 2026-11-16): in the exported HTML (Head) and in
// the browser tab after load (the Stack's document title), so search engines
// and tabs show "Sign in · AUTON" rather than one shared title. Renders nothing.
export function PageTitleHead({ title }: { title: string }) {
  return (
    <>
      <Head><title>{title}</title></Head>
      <Stack.Screen options={{ title }} />
    </>
  )
}
