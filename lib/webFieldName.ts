import { Platform } from 'react-native'

// react-native-web does not forward a `name` prop to the DOM <input>, and
// browsers need name (with id) to autofill credential/contact fields. Pass the
// result as `ref` on a TextInput; it sets the attribute on web, no-op on native.
export function webFieldName(name: string) {
  if (Platform.OS !== 'web') return undefined
  return (el: any) => { el?.setAttribute?.('name', name) }
}
