import { Redirect } from 'expo-router'

// The Team tab has no screen of its own — tapping Team in the left nav opens
// the Overview dashboard with TeamTabNav above it, and the sub-nav's other
// chips (Roster / Hours / Schedule) take it from there.
//
// `<Redirect>` rather than a router.replace() in an effect: this renders no
// frame of its own, so there is no placeholder flash before the redirect. It
// also leaves no /team entry in the history stack, so Back from /home goes
// wherever the user actually came from rather than bouncing through /team.
//
// /team stays in BottomNav's `team` ROUTE_MAP bucket so the nav item is
// correctly lit for the instant this route is mounted.
export default function TeamTab() {
  return <Redirect href="/home" />
}
