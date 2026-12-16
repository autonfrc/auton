import { ActivityIndicator, ActivityIndicatorProps } from 'react-native'
import { theme } from '../../lib/theme'

// The one loading spinner for the whole app. Always colors.textMid (muted grey)
// — never a hardcoded/blue color. See CLAUDE.md "Learned rules": spinners drift
// to old-theme blue one file at a time if each screen sets its own color prop.
type SpinnerProps = Omit<ActivityIndicatorProps, 'color'>

export function Spinner(props: SpinnerProps) {
  return <ActivityIndicator color={theme.colors.textMid} {...props} />
}
