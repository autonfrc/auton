import { storedUserId } from '../storedUser'
export { storedUserId } from '../storedUser'

// Whose data may be written to this device right now. Checked at the write itself
// (owner, 2026-12-01): an answer that arrives after a sign-out, or after someone else
// signed in, must not put the earlier person's data back.

/** This person is the one signed in here, so the device may keep their offline data. */
export function mayKeepFor(userId: string): boolean {
  return !!userId && storedUserId() === userId
}
