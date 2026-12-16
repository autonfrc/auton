import { Slot } from 'expo-router'
import { View } from 'react-native'
import Settings from '../../../components/settings/SettingsScreen'

// Settings v3 (polish v2): one screen for every /settings/* route. The layout
// renders Settings, which picks the section from the URL, so moving between
// sections keeps the screen (and any half-typed field) mounted while the URL,
// back and forward all work. The child routes below exist only so the URLs
// resolve; they render nothing.
export default function SettingsLayout() {
  return (
    <>
      <Settings />
      <View style={{ display: 'none' }}><Slot /></View>
    </>
  )
}
