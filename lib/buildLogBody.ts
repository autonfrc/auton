// A build log entry stores one text body. The three form sections are written
// into it as labeled blocks, so the detail page and card preview can keep
// rendering plain text. composeBuildLogBody and parseBuildLogBody are inverses
// for any body they produced; a body written before the sections existed
// parses as all "done".

const DONE_HEADER = 'What got done:'
const LEFT_HEADER = 'What still needs to be done:'
const BLOCK_HEADER = 'What challenges were encountered:'

export type BuildLogSections = { done: string; leftOff: string; blocking: string }

// The question text each section is stored under. Exported so the renderer shows
// exactly the wording the composer wrote, never a second copy of it.
export const BUILD_LOG_QUESTIONS = { done: DONE_HEADER, leftOff: LEFT_HEADER, blocking: BLOCK_HEADER } as const

// True for a body written by composeBuildLogBody; false for a legacy plain body.
export function hasBuildLogSections(body: string): boolean {
  return body.startsWith(`${DONE_HEADER}\n`)
}

// Only non-empty optional sections are written. "What got done" is always present.
export function composeBuildLogBody({ done, leftOff, blocking }: BuildLogSections): string {
  const sections: string[] = [`${DONE_HEADER}\n${done.trim()}`]
  if (leftOff.trim()) sections.push(`${LEFT_HEADER}\n${leftOff.trim()}`)
  if (blocking.trim()) sections.push(`${BLOCK_HEADER}\n${blocking.trim()}`)
  return sections.join('\n\n')
}

export function parseBuildLogBody(body: string): BuildLogSections {
  const doneMark = body.indexOf(`${DONE_HEADER}\n`)
  if (doneMark === -1) return { done: body.trim(), leftOff: '', blocking: '' }

  const leftMark = body.indexOf(`\n\n${LEFT_HEADER}\n`)
  const blockMark = body.indexOf(`\n\n${BLOCK_HEADER}\n`)

  const doneStart = doneMark + DONE_HEADER.length + 1
  const doneEnd = [leftMark, blockMark].filter(i => i >= 0).sort((a, b) => a - b)[0] ?? body.length
  const done = body.slice(doneStart, doneEnd).trim()

  let leftOff = ''
  if (leftMark >= 0) {
    const start = leftMark + 2 + LEFT_HEADER.length + 1
    const end = blockMark > leftMark ? blockMark : body.length
    leftOff = body.slice(start, end).trim()
  }

  let blocking = ''
  if (blockMark >= 0) {
    const start = blockMark + 2 + BLOCK_HEADER.length + 1
    const end = leftMark > blockMark ? leftMark : body.length
    blocking = body.slice(start, end).trim()
  }

  return { done, leftOff, blocking }
}
