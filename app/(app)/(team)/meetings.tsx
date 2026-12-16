import { Redirect } from 'expo-router'
export default function MeetingsRedirect() {
  return <Redirect href={'/(app)/schedule' as any} />
}
