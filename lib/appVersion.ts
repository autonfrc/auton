// The app's build number and the server's minimum (owner, 2026-12-10;
// migration 191). Raise APP_BUILD by one in the same commit as any server
// change that older apps cannot work with, and raise public.app_min_build() to
// the same number in that change's migration. An app whose APP_BUILD is lower
// than the server's minimum asks the person to close and reopen it
// (components/ui/AppUpdateNotice.tsx), which loads the current version.
import { supabase } from './supabase'

export const APP_BUILD = 4

export const UPDATE_TEXT = 'Update AUTON: close and reopen the app'

/** True when the server needs a newer app. False when it doesn't, or can't be asked (offline). */
export async function appIsOutdated(): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('app_min_build')
    if (error || typeof data !== 'number') return false
    return data > APP_BUILD
  } catch {
    return false
  }
}
