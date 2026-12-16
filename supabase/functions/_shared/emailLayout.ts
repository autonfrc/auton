// One layout for every email AUTON sends (owner, 2026-11-19), matching the
// Supabase Auth templates in docs/email-templates.md: the header image (the
// "Au." mark plus the AUTON wordmark, 2x, alt "AUTON"), system fonts only,
// tables only (Outlook for Windows), a white card on light grey, and the most
// important line (the date, the action) first and big. Every email goes out as
// HTML AND plain text; renderEmail() builds both from one spec, so they never
// drift. Everything passed in is escaped: user text (an announcement, a parent
// message) can never inject markup.

export const EMAIL_HEADER_IMAGE = 'https://autonfrc.com/email/auton-header.png'
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

export type EmailSpec = {
  /** Small capitals line above the headline, e.g. "Meeting reminder · Team 4456". */
  kicker?: string
  /** The most important line, big: the date, the action. */
  headline: string
  /** A second prominent line under the headline (e.g. the meeting title). */
  lead?: string
  /** Text someone typed (an announcement, a parent message), shown large in a quiet box. */
  message?: string
  /** A one-time code, alone in a light box at 36 px, selectable in one go. */
  code?: string
  /** Ordinary paragraphs. */
  paragraphs?: string[]
  /** Action rows (the weekly check-in): a title, an optional detail line, and a link to
   *  where it is fixed. */
  items?: { title: string; detail?: string; link: { label: string; url: string } }[]
  /** Label / value rows (the claim review details). */
  details?: [string, string][]
  /** Main button(s). The first is filled, any others are outlined. */
  buttons?: { label: string; url: string }[]
  /** Put the buttons right under the headline (when the action IS the email). */
  actionFirst?: boolean
  /** Small grey lines at the end (support address, why you got this). */
  footer?: string[]
  /** Member emails a person can turn off: a one-click unsubscribe and the Settings page. */
  preferences?: { url: string; settingsUrl: string }
  /** Parent emails: the one-click unsubscribe (deletes the contact). */
  unsubscribe?: { url: string; teamName: string }
  /** Render with the Supabase Auth templates' exact markup (docs/email-templates.md):
   *  a code email AUTON sends itself must look identical to Auth's own. Uses
   *  headline, lead, code, paragraphs; the footer is always the support line. */
  authStyle?: boolean
}

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}
const br = (s: string) => esc(s).replace(/\r?\n/g, '<br>')
const httpUrl = (u: string) => (/^https:\/\//.test(u) ? u : '#')

function unsubscribeLines(u: { url: string; teamName: string }): string[] {
  return [
    `You are receiving this because a mentor of ${u.teamName} added your address to AUTON's parent notifications.`,
    `To unsubscribe from these notifications: ${u.url}`,
    `You can also reply to this email or contact your team's mentor.`,
  ]
}

export function renderText(spec: EmailSpec): string {
  const out: string[] = []
  if (spec.kicker) out.push(spec.kicker)
  out.push(spec.headline)
  if (spec.lead) out.push(spec.lead)
  if (spec.code) out.push('', spec.code)
  if (spec.message) out.push('', spec.message.trim())
  const btns = (spec.buttons ?? []).flatMap((b) => ['', `${b.label}: ${b.url}`])
  if (spec.actionFirst) out.push(...btns)
  for (const p of spec.paragraphs ?? []) out.push('', p)
  for (const it of spec.items ?? []) {
    out.push('', `- ${it.title}`)
    if (it.detail) out.push(`  ${it.detail}`)
    out.push(`  ${it.link.label}: ${it.link.url}`)
  }
  if (spec.details?.length) {
    out.push('')
    const w = Math.max(...spec.details.map(([k]) => k.length)) + 2
    for (const [k, v] of spec.details) out.push(`${(k + ':').padEnd(w)}${v}`)
  }
  if (!spec.actionFirst) out.push(...btns)
  if (spec.footer?.length) out.push('', ...spec.footer)
  if (spec.preferences) out.push('', `Unsubscribe: ${spec.preferences.url}`, `Or change it in Settings: ${spec.preferences.settingsUrl}`)
  if (spec.unsubscribe) out.push('', '---', ...unsubscribeLines(spec.unsubscribe))
  return out.join('\n')
}

// The Auth templates' markup (docs/email-templates.md, "Confirm signup"), line for
// line: _tests/email_layout_test.ts renders signupCode() and compares it with the
// docs copy, so the two cannot drift.
function renderAuthHtml(spec: EmailSpec): string {
  // Text content only (never an attribute), so quotes need no escaping, as in the template.
  const txt = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const ps = spec.paragraphs ?? []
  const paras = ps.map((t, i) => `            <p style="margin:0 0 ${i === ps.length - 1 ? 24 : 16}px;font-size:15px;line-height:22px;color:#3A3F44">${txt(t)}</p>`)
  return [
    `<!-- AUTON Auth email (owner, 2026-11-19): system fonts only, the header is one 2x image. -->`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F4F5F6" style="background:#F4F5F6">`,
    `  <tr>`,
    `    <td align="center" style="padding:24px 12px">`,
    `      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="max-width:480px;background:#FFFFFF;border:1px solid #E1E4E8;border-radius:8px">`,
    `        <tr>`,
    `          <td style="padding:28px 28px 8px">`,
    `            <img src="${EMAIL_HEADER_IMAGE}" width="150" height="40" alt="AUTON" style="display:block;width:150px;height:40px;border:0;font-family:${FONT};font-size:20px;font-weight:700;letter-spacing:6px;line-height:40px;color:#141619">`,
    `          </td>`,
    `        </tr>`,
    `        <tr>`,
    `          <td style="padding:20px 28px 28px;font-family:${FONT};color:#1F2328">`,
    `            <h1 style="margin:0 0 12px;font-family:${FONT};font-size:22px;line-height:28px;font-weight:600;color:#141619">${txt(spec.headline)}</h1>`,
    ...(spec.lead ? [`            <p style="margin:0 0 20px;font-size:16px;line-height:24px">${txt(spec.lead)}</p>`] : []),
    ...(spec.code ? [
      `            <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px">`,
      `              <tr>`,
      `                <td bgcolor="#F4F5F6" style="padding:14px 14px 14px 22px;background:#F4F5F6;border:1px solid #D5D8DB;border-radius:6px;font-family:${FONT};font-size:36px;line-height:44px;font-weight:700;letter-spacing:8px;color:#141619;-webkit-user-select:all;user-select:all">${txt(spec.code)}</td>`,
      `              </tr>`,
      `            </table>`,
    ] : []),
    ...paras,
    `            <p style="margin:0;padding-top:16px;border-top:1px solid #E1E4E8;font-size:13px;line-height:20px;color:#6B7075">AUTON · <a href="mailto:support@autonfrc.com" style="color:#6B7075">support@autonfrc.com</a></p>`,
    `          </td>`,
    `        </tr>`,
    `      </table>`,
    `    </td>`,
    `  </tr>`,
    `</table>`,
  ].join('\n')
}

export function renderHtml(spec: EmailSpec): string {
  if (spec.authStyle) return renderAuthHtml(spec)
  const p = (html: string, extra = '') => `<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:#1F2328${extra}">${html}</p>`
  const parts: string[] = []
  if (spec.kicker) parts.push(`<p style="margin:0 0 8px;font-size:12px;line-height:16px;font-weight:600;letter-spacing:1px;text-transform:uppercase;color:#6B7075">${esc(spec.kicker)}</p>`)
  parts.push(`<h1 style="margin:0 0 ${spec.lead ? 6 : 16}px;font-family:${FONT};font-size:26px;line-height:32px;font-weight:700;color:#141619">${esc(spec.headline)}</h1>`)
  if (spec.lead) parts.push(`<p style="margin:0 0 20px;font-size:18px;line-height:26px;font-weight:600;color:#3A3F44">${esc(spec.lead)}</p>`)
  if (spec.code) {
    parts.push(`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px"><tr><td bgcolor="#F4F5F6" style="padding:14px 14px 14px 22px;background:#F4F5F6;border:1px solid #D5D8DB;border-radius:6px;font-family:${FONT};font-size:36px;line-height:44px;font-weight:700;letter-spacing:8px;color:#141619;-webkit-user-select:all;user-select:all">${esc(spec.code)}</td></tr></table>`)
  }
  if (spec.message) {
    parts.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px"><tr><td bgcolor="#F4F5F6" style="padding:16px 18px;background:#F4F5F6;border:1px solid #E1E4E8;border-radius:6px;font-family:${FONT};font-size:17px;line-height:26px;color:#141619">${br(spec.message.trim())}</td></tr></table>`)
  }
  let buttons = ''
  if (spec.buttons?.length) {
    const cells = spec.buttons.map((b, i) => {
      const filled = i === 0
      return `<td style="padding:0 10px 10px 0"><a href="${esc(httpUrl(b.url))}" style="display:inline-block;padding:12px 20px;border-radius:6px;font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;text-decoration:none;${filled ? 'background:#141619;color:#FFFFFF;border:1px solid #141619' : 'background:#FFFFFF;color:#141619;border:1px solid #9AA0A6'}">${esc(b.label)}</a></td>`
    }).join('')
    buttons = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 14px"><tr>${cells}</tr></table>`
  }
  if (spec.actionFirst && buttons) parts.push(buttons)
  for (const t of spec.paragraphs ?? []) parts.push(p(br(t)))
  if (spec.items?.length) {
    const last = spec.items.length - 1
    const rows = spec.items.map((it, i) =>
      `<tr><td style="padding:14px 0;${i < last ? 'border-bottom:1px solid #E1E4E8;' : ''}font-family:${FONT}">` +
      `<p style="margin:0;font-size:16px;line-height:22px;font-weight:600;color:#141619">${esc(it.title)}</p>` +
      (it.detail ? `<p style="margin:4px 0 0;font-size:14px;line-height:20px;color:#3A3F44">${br(it.detail)}</p>` : '') +
      `<p style="margin:8px 0 0;font-size:14px;line-height:20px"><a href="${esc(httpUrl(it.link.url))}" style="color:#141619;font-weight:600;text-decoration:underline">${esc(it.link.label)} &rsaquo;</a></p>` +
      `</td></tr>`).join('')
    parts.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;border-top:1px solid #E1E4E8">${rows}</table>`)
  }
  if (spec.details?.length) {
    const rows = spec.details.map(([k, v]) =>
      `<tr><td valign="top" style="padding:6px 12px 6px 0;font-family:${FONT};font-size:14px;line-height:20px;color:#6B7075;white-space:nowrap">${esc(k)}</td><td valign="top" style="padding:6px 0;font-family:${FONT};font-size:15px;line-height:20px;color:#141619;word-break:break-word">${br(v)}</td></tr>`).join('')
    parts.push(`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;border-top:1px solid #E1E4E8;border-bottom:1px solid #E1E4E8;width:100%">${rows}</table>`)
  }
  if (!spec.actionFirst && buttons) parts.push(buttons)
  const foot = [...(spec.footer ?? [])]
  const footHtml = foot.map((l) => esc(l).replace('support@autonfrc.com', '<a href="mailto:support@autonfrc.com" style="color:#6B7075">support@autonfrc.com</a>'))
  if (spec.preferences) {
    footHtml.push(`<a href="${esc(httpUrl(spec.preferences.url))}" style="color:#3A3F44;font-weight:600">Unsubscribe</a> or change it in <a href="${esc(httpUrl(spec.preferences.settingsUrl))}" style="color:#3A3F44">Settings</a>.`)
  }
  if (spec.unsubscribe) {
    const u = spec.unsubscribe
    footHtml.push(
      `You are receiving this because a mentor of ${esc(u.teamName)} added your address to AUTON's parent notifications.`,
      `<a href="${esc(httpUrl(u.url))}" style="color:#3A3F44;font-weight:600">Unsubscribe from these notifications</a>. You can also reply to this email or contact your team's mentor.`,
    )
  }
  if (footHtml.length) {
    parts.push(`<p style="margin:8px 0 0;padding-top:16px;border-top:1px solid #E1E4E8;font-size:13px;line-height:20px;color:#6B7075">${footHtml.join('<br>')}</p>`)
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(spec.headline)}</title></head>
<body style="margin:0;padding:0;background:#F4F5F6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F4F5F6" style="background:#F4F5F6">
  <tr>
    <td align="center" style="padding:24px 12px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="max-width:520px;background:#FFFFFF;border:1px solid #E1E4E8;border-radius:8px">
        <tr>
          <td style="padding:28px 28px 8px">
            <img src="${EMAIL_HEADER_IMAGE}" width="150" height="40" alt="AUTON" style="display:block;width:150px;height:40px;border:0;font-family:${FONT};font-size:20px;font-weight:700;letter-spacing:6px;line-height:40px;color:#141619">
          </td>
        </tr>
        <tr>
          <td style="padding:20px 28px 28px;font-family:${FONT};color:#1F2328">
            ${parts.join('\n            ')}
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body></html>`
}

export function renderEmail(spec: EmailSpec): { text: string; html: string } {
  return { text: renderText(spec), html: renderHtml(spec) }
}
