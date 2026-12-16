// The one place notification chip labels are defined. Both the /home
// Notifications panel (app/(app)/(team)/home.tsx) and the full list
// (app/(app)/notifications.tsx) import this, so a notification cannot wear one
// label on one screen and a different one on the other.
//
// Typed against NotificationKind rather than Record<string, string>: adding a
// kind to usePersonalNotifications.ts without a label here is a compile error, not
// a chip that quietly renders blank. Colors and tap routes are NOT shared - each
// screen (and usePersonalNotifications for routes) keeps its own.
import type { NotificationKind } from './usePersonalNotifications'

// Short codes of at most five letters in a fixed-width tag (owner, 2026-12-02), so
// every row's text starts at the same place.
export const NOTIFICATION_KIND_LABEL: Record<NotificationKind, string> = {
  announcement: 'ANNC',
  scout_assigned: 'SCOUT',
  hours_decided: 'HOURS',
  meeting_soon: 'MEET',
  member_joined_as_lead: 'JOIN',
  pending_mentor_request: 'MNTR',
  minor_joined_as_lead: 'JOIN',
  project_added: 'PROJ',
  project_status_changed: 'PROJ',
  task_added: 'TASK',
  task_overdue: 'LATE',
  task_due_soon: 'SOON',
  added_to_sub_team: 'TEAM',
  removed_from_sub_team: 'TEAM',
  role_changed: 'ROLE',
  permissions_changed: 'ROLE',
  treasurer_appointed: 'ROLE',
  mentor_approved: 'MNTR',
  mentor_rejected: 'MNTR',
  safety_flag: 'FLAG',
  mentor_offer: 'ROLE',
}

/** The tag's fixed width: five letters of the tag style plus its padding. */
export const NOTIFICATION_TAG_WIDTH = 56
