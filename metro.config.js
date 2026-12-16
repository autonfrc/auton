// Extends Expo's default Metro config to treat .woff2 as a static asset
// (require()-able, resolved to a bundled URI via expo-asset) rather than a
// source file. Needed by app/_layout.tsx's web @font-face injection, which
// requires .woff2 font files — Metro's default assetExts list doesn't include
// it, so without this the web build fails with "Unable to resolve module".
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)

config.resolver.assetExts = [...config.resolver.assetExts, 'woff2']

module.exports = config
