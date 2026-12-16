import { Redirect } from 'expo-router'
export default function CalendarRedirect() {
  return <Redirect href={'/(app)/schedule' as any} />
}
