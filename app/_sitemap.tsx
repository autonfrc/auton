import { Redirect } from 'expo-router'

// Security audit L9 (2026-11-08): expo-router serves a list of every route at
// /_sitemap unless the app provides its own. This replaces it with a redirect
// to the start page, so production never lists the app's routes.
export default function Sitemap() {
  return <Redirect href="/" />
}
