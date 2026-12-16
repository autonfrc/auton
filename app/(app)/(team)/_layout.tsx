import { Stack } from 'expo-router'

// The `(team)` group's only job is to keep these screens in one Stack.
//
// TeamTabNav is deliberately NOT mounted here. It has to render below each
// screen's page header (title -> hairline -> chips), and this file sits above
// every header — there is no shared header component to render after, so a
// mount here can only land above all of them, which inverts that order and
// puts the chips under BottomNav's floating hamburger on <768px. Each screen
// mounts it directly instead: home, schedule, hours, roster, and (outside this
// group) meeting/[id].
//
// That also removes the need for the old /build-log/* guard — those three
// screens live in this group for historical reasons but belong to the PROJECTS
// tab, and now they simply never mount the component.
export default function TeamLayout() {
  return <Stack screenOptions={{ headerShown: false }} />
}
