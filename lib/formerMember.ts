// Shown wherever a team record outlives its author: the account was deleted
// (migration 143 sets the author column to NULL so the team keeps the record)
// or the profile can no longer be read. One constant so every surface says the
// same thing. Never show a raw id, an email or '[deleted]' for a person.
export const FORMER_MEMBER = 'Former member'
