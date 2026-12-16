import { SANS } from '../../lib/fonts'
import { Platform, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { BUILD_LOG_QUESTIONS, hasBuildLogSections, parseBuildLogBody } from '../../lib/buildLogBody'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'


// A build log body is stored as labeled blocks (lib/buildLogBody). Each question
// renders bold, with its answer in muted grey directly beneath. A legacy body
// with no labels renders as one grey block. `collapsed` clamps every answer so
// a feed card stays short; the detail page passes nothing and shows it all.
export function BuildLogBody({ body, collapsed, size = 'card' }: {
  body: string
  collapsed?: boolean
  size?: 'card' | 'page'
}) {
  const answerSize = size === 'page' ? 15 : 14
  const lineHeight = size === 'page' ? 24 : 22
  const lines = collapsed ? 4 : undefined

  const questionStyle = {
    fontFamily: SANS, fontSize: answerSize, fontWeight: '600' as const,
    color: cv('var(--fg)', theme.colors.textHi) as any,
    lineHeight,
  }
  const answerStyle = {
    fontFamily: SANS, fontSize: answerSize, fontWeight: '400' as const,
    color: cv('var(--muted)', theme.colors.textMid) as any,
    lineHeight,
  }

  if (!hasBuildLogSections(body)) {
    return (
      <Text style={[answerStyle, { paddingHorizontal: 16, paddingBottom: 12 }]} numberOfLines={lines}>
        {body}
      </Text>
    )
  }

  const sections = parseBuildLogBody(body)
  const blocks: { question: string; answer: string }[] = [
    { question: BUILD_LOG_QUESTIONS.done, answer: sections.done },
  ]
  if (sections.leftOff) blocks.push({ question: BUILD_LOG_QUESTIONS.leftOff, answer: sections.leftOff })
  if (sections.blocking) blocks.push({ question: BUILD_LOG_QUESTIONS.blocking, answer: sections.blocking })

  return (
    <View style={{ gap: 14, paddingHorizontal: 16, paddingBottom: 12 }}>
      {blocks.map(b => (
        <View key={b.question} style={{ gap: 2 }}>
          <Text style={questionStyle}>{b.question}</Text>
          <Text style={answerStyle} numberOfLines={lines}>{b.answer}</Text>
        </View>
      ))}
    </View>
  )
}
