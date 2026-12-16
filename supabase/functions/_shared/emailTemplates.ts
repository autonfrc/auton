// The wording of every email AUTON sends, as EmailSpec values for
// _shared/emailLayout.ts (owner, 2026-11-19: one layout, HTML plus plain text,
// the most important line first and big). The senders call these; so does the
// preview sheet (scripts/email/preview.ts), so what is previewed is what is sent.
import type { EmailSpec } from './emailLayout.ts'

const SUPPORT = 'Questions: support@autonfrc.com'

// ── Meetings ────────────────────────────────────────────────────────────────
export function meetingReminderMember(a: { teamName: string; title: string; dateLabel: string; timeLabel: string; appUrl: string }): EmailSpec {
  return {
    kicker: `Meeting reminder · ${a.teamName}`,
    headline: `${a.dateLabel} at ${a.timeLabel}`,
    lead: a.title,
    buttons: [{ label: 'Open AUTON', url: a.appUrl }],
  }
}

export function meetingReminderParent(a: { teamName: string; childName: string; title: string; dateLabel: string; timeLabel: string; unsubscribeUrl: string }): EmailSpec {
  return {
    kicker: `Meeting reminder · ${a.teamName}`,
    headline: `${a.dateLabel} at ${a.timeLabel}`,
    lead: a.title,
    paragraphs: [`For the parent or guardian of ${a.childName}.`],
    unsubscribe: { url: a.unsubscribeUrl, teamName: a.teamName },
  }
}

// ── Announcements and parent messages ───────────────────────────────────────
export function announcementMember(a: { teamName: string; body: string; appUrl: string }): EmailSpec {
  return {
    kicker: `Announcement · ${a.teamName}`,
    headline: `New announcement from ${a.teamName}`,
    message: a.body,
    buttons: [{ label: 'Open AUTON', url: a.appUrl }],
  }
}

export function announcementParent(a: { teamName: string; childName: string; body: string; unsubscribeUrl: string }): EmailSpec {
  return {
    kicker: `Announcement · ${a.teamName}`,
    headline: `New announcement from ${a.teamName}`,
    message: a.body,
    paragraphs: [`For the parent or guardian of ${a.childName}.`],
    unsubscribe: { url: a.unsubscribeUrl, teamName: a.teamName },
  }
}

export function parentMessage(a: { teamName: string; subject: string; message: string; senderName: string; unsubscribeUrl: string }): EmailSpec {
  return {
    kicker: `Message from ${a.teamName}`,
    headline: a.subject,
    message: a.message,
    paragraphs: [`Sent by ${a.senderName} of ${a.teamName} through AUTON.`],
    unsubscribe: { url: a.unsubscribeUrl, teamName: a.teamName },
  }
}

// ── Team claims ─────────────────────────────────────────────────────────────
export function claimReview(a: {
  fresh: boolean; teamNumber: number; teamName: string; name: string; organization: string; title: string
  schoolEmail: string; verificationLink: string; note: string; claimId: string; claimerId: string
  accountEmail: string; approveUrl: string; declineUrl: string; days: number
}): EmailSpec {
  return {
    kicker: a.fresh ? 'New review link' : 'New team claim',
    headline: `Review the claim for Team ${a.teamNumber}`,
    lead: a.fresh ? 'The earlier link expired or was replaced and no longer works.' : undefined,
    buttons: [{ label: 'Approve…', url: a.approveUrl }, { label: 'Decline…', url: a.declineUrl }],
    actionFirst: true,
    paragraphs: [
      'Both buttons open the review page with the claim and Approve and Decline buttons; opening a link changes nothing. Approving makes the claimer the team admin at once.',
      'The claimer confirmed that they are an adult (18+) and an authorized administrator or representative of the organization below, and that its administration knows the team is using AUTON.',
    ],
    details: [
      ['Team number', String(a.teamNumber)],
      ['Team name', a.teamName],
      ['Name', a.name],
      ['School/organization', a.organization],
      ['Title or role', a.title],
      ['School email', a.schoolEmail],
      ['Verification link', a.verificationLink],
      ['Note', a.note],
      ['Account email', a.accountEmail],
      ['Claim ID', a.claimId],
      ['Claimer', a.claimerId],
    ],
    footer: [
      `The links expire in ${a.days} days and stop working once the claim is decided. If they expire first, open one anyway and press "Email a new link to support", or wait: a new link is emailed here automatically within a day.`,
    ],
  }
}

export function claimApproved(a: { teamNumber: number; appUrl: string }): EmailSpec {
  return {
    headline: `Your claim for Team ${a.teamNumber} was approved`,
    paragraphs: ['You are now the team admin. Sign in to set up your team.'],
    buttons: [{ label: 'Sign in to AUTON', url: a.appUrl }],
    footer: [SUPPORT],
  }
}

export function claimDeclined(a: { teamNumber: number }): EmailSpec {
  return {
    headline: `Your claim for Team ${a.teamNumber} was not approved`,
    paragraphs: [
      'Thank you for your interest in AUTON. Your claim was not approved at this time.',
      "If you'd like to be reconsidered or have questions, reach out to support@autonfrc.com.",
    ],
  }
}

// ── Accounts and contracts ──────────────────────────────────────────────────
export function accountDeletion(a: { step: 'notice' | 'reminder'; why: string; deleteOn: string; keepsTeamContent: boolean; entryUrl: string }): EmailSpec {
  return {
    kicker: a.step === 'notice' ? 'Account notice' : 'Reminder',
    headline: `Your account will be deleted on ${a.deleteOn}`,
    lead: a.step === 'notice' ? a.why : 'Your AUTON account is still not on a team.',
    paragraphs: [
      ...(a.step === 'notice' ? ['An AUTON account that is not on a team is deleted after 30 days.'] : []),
      'To keep it, sign in and join a team with a student code or mentor code from your team before then.',
      ...(a.keepsTeamContent ? ['What you added to your team stays with the team, shown as "Former member".'] : []),
      'To delete your account sooner, sign in and use Settings > Delete Account.',
    ],
    buttons: [{ label: 'Join a team', url: a.entryUrl }],
    footer: [SUPPORT],
  }
}

export function contractExportReady(a: { team: number; endOn: string; downloadUntil: string; wipeOn: string; settingsUrl: string }): EmailSpec {
  return {
    kicker: `Team ${a.team}`,
    headline: `Download your team's data by ${a.downloadUntil}`,
    lead: `Team ${a.team}'s contract ended on ${a.endOn}. Its full export is ready.`,
    paragraphs: [
      "The export has every record, as JSON and CSV, and the team's files. Sign in as the team admin and open Settings > Team Data to download it.",
      `On ${a.wipeOn} all of the team's data will be deleted from AUTON. To keep using AUTON instead, set a new contract end date in Settings > Team Data before then.`,
    ],
    buttons: [{ label: 'Open Team Data', url: a.settingsUrl }],
    footer: [SUPPORT],
  }
}

export function contractReminder(a: { team: number; endOn: string; daysLeft: number; wipeOn: string; settingsUrl: string }): EmailSpec {
  return {
    kicker: `Team ${a.team}`,
    headline: `Contract ends on ${a.endOn}`,
    lead: `In ${a.daysLeft} day${a.daysLeft === 1 ? '' : 's'}.`,
    paragraphs: [
      "On that date we make a full export of the team's data for you to download, and email you when it is ready.",
      `On ${a.wipeOn} all of the team's data is deleted from AUTON: meetings, hours, chat, scouting, projects, files and parent contacts. Members' accounts are deleted 30 days after that unless they join another team.`,
      'To keep using AUTON, change the contract end date in Settings > Team Data.',
    ],
    buttons: [{ label: 'Open Team Data', url: a.settingsUrl }],
    footer: [SUPPORT],
  }
}

// Content-free by rule (CLAUDE.md, orphaned teams): the team number and dates only.
export function orphanNotice(a: { team: number; wipeOn: string }): EmailSpec {
  return {
    kicker: `Team ${a.team}`,
    headline: `Team ${a.team} is read-only: it has no adult`,
    paragraphs: [
      `An authorized adult can reclaim it through AUTON's team claim (reviewed by AUTON) before ${a.wipeOn}.`,
      `If nobody does, all of the team's data is deleted automatically on ${a.wipeOn}.`,
    ],
    footer: ['This message contains no team data.'],
  }
}

// ── Safety (content-free by rule: never a flag, a name or any text) ─────────
export function safetyAlert(a: { headline: string; safetyUrl: string }): EmailSpec {
  return { headline: a.headline, buttons: [{ label: 'Open AUTON', url: a.safetyUrl }] }
}

/** Outside safety contacts get exactly this sentence and nothing else (non-negotiable 2). */
export function safetyOutsideNotice(text: string): EmailSpec {
  return { headline: text }
}

export function safetySupportFallback(text: string): EmailSpec {
  return { kicker: 'Support', headline: 'A safety alert has no one to receive it', paragraphs: [text] }
}

// ── Sign-up code, sent by signup-email after a corrected address ─────────────
// Same words as the Supabase "Confirm signup" template (docs/email-templates.md).
export function signupCode(a: { code: string }): EmailSpec {
  return {
    // Identical to Auth's "Confirm signup" email (owner, 2026-11-20).
    authStyle: true,
    headline: 'Confirm your email',
    lead: 'Enter this code in AUTON to finish creating your account:',
    code: a.code,
    paragraphs: [
      "The code works for 1 hour. If the AUTON page is closed, sign in with your email and password and you'll be asked for the code; you can get a new one there.",
      "If you didn't ask for this, ignore this email. No account is confirmed without the code.",
    ],
    footer: ['AUTON · support@autonfrc.com'],
  }
}

// ── Weekly check-in (owner, 2026-12-08) ─────────────────────────────────────
export type CheckinItem =
  | { kind: 'mentors'; names: string[] }
  | { kind: 'unconfirmed'; count: number }
  | { kind: 'backup_admin' }
  | { kind: 'inactive'; days: number }

export function checkinSubject(team: number, n: number): string {
  return `AUTON check-in: ${n === 1 ? '1 thing' : `${n} things`} for Team ${team}`
}

export function weeklyCheckin(a: { team: number; role: 'team_admin' | 'mentor'; items: CheckinItem[]; appUrl: string; unsubscribeUrl: string }): EmailSpec {
  const url = (p: string) => `${a.appUrl}${p}`
  const items = a.items.map((it) => {
    switch (it.kind) {
      case 'mentors': return {
        title: it.names.length === 1 ? '1 mentor is waiting for approval' : `${it.names.length} mentors are waiting for approval`,
        detail: it.names.join(', '), link: { label: 'Review in Roster', url: url('/roster') } }
      case 'unconfirmed': return {
        title: it.count === 1 ? "1 student hasn't confirmed their email" : `${it.count} students haven't confirmed their email`,
        detail: "They signed up with your student code but haven't entered the code we emailed them. Roster shows who, and whether the email bounced. Unconfirmed sign-ups are deleted after 30 days.",
        link: { label: 'See who in Roster', url: url('/roster') } }
      case 'backup_admin': return {
        title: 'No backup admin yet',
        detail: 'A backup admin takes over if you leave, so your team never ends up without an adult in charge.',
        link: { label: 'Choose one in Roster', url: url('/roster') } }
      case 'inactive': return {
        title: `No team activity in ${it.days} days`,
        detail: 'No meetings, sign-ins, posts or scouting since then.',
        link: { label: 'Plan a meeting', url: url('/schedule') } }
    }
  })
  return {
    kicker: `Weekly check-in · Team ${a.team}`,
    headline: items.length === 1 ? 'One thing needs you this week' : `${items.length} things need you this week`,
    items,
    footer: [
      'Need help with anything? Just reply to this email.',
      a.role === 'team_admin'
        ? `You get this because you're the team admin of Team ${a.team}. It comes on Mondays, only when there's something to do.`
        : `You get this because you turned on weekly check-ins for Team ${a.team}. It comes on Mondays, only when there's something to do.`,
    ],
    preferences: { url: a.unsubscribeUrl, settingsUrl: url('/settings/notifications') },
  }
}
