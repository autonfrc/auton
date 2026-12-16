// The fonts useFonts() loads in the native app: the original TTF/OTF files (no
// native font loader understands WOFF2). Web gets lib/fontMap.web.ts instead.
export const rootFontMap = {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MonaSans_400Regular:          require('../assets/fonts/MonaSans-Regular.ttf'),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MonaSans_500Medium:           require('../assets/fonts/MonaSans-Medium.ttf'),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MonaSans_600SemiBold:         require('../assets/fonts/MonaSans-SemiBold.ttf'),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MonaSans_700Bold:             require('../assets/fonts/MonaSans-Bold.ttf'),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MonaspaceNeon_400Regular:     require('../assets/fonts/MonaspaceNeon-Regular.otf'),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MonaspaceNeon_500Medium:      require('../assets/fonts/MonaspaceNeon-Medium.otf'),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MonaspaceNeon_600SemiBold:    require('../assets/fonts/MonaspaceNeon-SemiBold.otf'),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MonaspaceNeon_700Bold:        require('../assets/fonts/MonaspaceNeon-Bold.otf'),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MonaspaceKrypton_400Regular:  require('../assets/fonts/MonaspaceKrypton-Regular.otf'),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MonaspaceKrypton_500Medium:   require('../assets/fonts/MonaspaceKrypton-Medium.otf'),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MonaspaceKrypton_600SemiBold: require('../assets/fonts/MonaspaceKrypton-SemiBold.otf'),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MonaspaceKrypton_700Bold:     require('../assets/fonts/MonaspaceKrypton-Bold.otf'),
}
