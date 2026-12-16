// Settings › Features (migration 202; owner, 2026-12-15). The team admin turns
// off a whole section, or single pages and parts in it. Off hides them in the
// app and the database refuses them; nothing is deleted, and turning a feature
// back on shows its data again. The server checks is_team_admin; this section
// only renders for the team admin.
//
// "Turn off all communication to students" turns off the six student
// communication keys in one call and then says exactly what turned off. Every
// item stays editable afterwards.
import { useState } from 'react'
import { Text, View } from 'react-native'
import { cv } from '../../lib/cv'
import { SANS } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import {
  FEATURE_TREE, STUDENT_COMMS_PRESET, featureOff, labelOf, presetStaysOn, setTeamFeatures, useTeamModules,
  type FeatureChange, type TeamModule,
} from '../../lib/teamModules'
import { BarePanel as Panel } from '../ui/Panel'
import { SectionLabel } from '../ui'
import { ModalSheet, ModalBody } from '../ui/ModalSheet'
import { ModalBtn } from '../ui/ModalBtn'
import { OnOffTrack, SettingsChip, SettingsRow } from '../ui/SettingsRow'

export const HIDES_PAGE_NOTE = 'Hides the page only.'
export const TEAM_DECIDES_NOTE = 'AUTON provides these controls. Your team decides what its own rules require.'

function BulletList({ items, testID }: { items: string[]; testID: string }) {
  return (
    <View style={{ gap: 4 }} testID={testID}>
      {items.map((t) => (
        <Text key={t} style={{ fontFamily: SANS, fontSize: 14, lineHeight: 20, color: cv('var(--fg)', theme.colors.textHi) as any }}>
          {'•  '}{t}
        </Text>
      ))}
    </View>
  )
}

export function FeatureControls({ teamNumber }: { teamNumber: number }) {
  const modules = useTeamModules()
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [presetResult, setPresetResult] = useState<FeatureChange[] | null>(null)
  const [presetOff, setPresetOff] = useState<string[]>([])

  const change = async (key: TeamModule, on: boolean) => {
    setBusy(key)
    const r = await setTeamFeatures(teamNumber, { [key]: on })
    setErr(r.error)
    setBusy(null)
  }
  const applyPreset = async () => {
    setBusy('preset')
    const r = await setTeamFeatures(teamNumber, Object.fromEntries(STUDENT_COMMS_PRESET.map((k) => [k, false])))
    setErr(r.error)
    setBusy(null)
    if (!r.error) { setPresetOff(r.off); setPresetResult(r.changed.filter((c) => !c.on)) }
  }
  const locked = busy !== null || !modules.live

  return (
    <View style={{ gap: 16 }}>
      <Panel>
        <SettingsRow first stack label="How it works" hint="A feature you turn off disappears for everyone on the team, and AUTON stops sending its emails and notifications. Nothing is deleted: turning a feature back on brings its data back.">
          {!!err && <Text testID="features-error" style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', theme.colors.danger) as any }}>{err}</Text>}
        </SettingsRow>
        <SettingsRow
          label="Turn off all communication to students"
          hint="Channels people make, the team and leads channels, polls, announcements and their emails, parent emails, and automated notices to students. The mentors channel and emails to adults stay on. You can change each item afterwards."
          testID="features-preset"
        >
          <SettingsChip label="TURN OFF" busy={busy === 'preset'} disabled={locked} onPress={applyPreset} testID="features-preset-apply" />
        </SettingsRow>
      </Panel>

      {FEATURE_TREE.map((g) => {
        const sectionOff = !!g.section && featureOff(modules.off, g.section)
        return (
          <View key={g.title} style={{ gap: 8 }} testID={`features-group-${g.title.toLowerCase()}`}>
            <SectionLabel>{g.title}</SectionLabel>
            <Panel>
              {!!g.section && (
                <SettingsRow first label={`All of ${g.title}`} hint={g.sectionDescription} testID={`settings-feature-${g.section}`}>
                  <OnOffTrack
                    testID={`settings-feature-${g.section}-switch`}
                    value={!sectionOff}
                    disabled={locked}
                    onChange={(on) => change(g.section!, on)}
                  />
                </SettingsRow>
              )}
              {g.items.map((it, i) => (
                <SettingsRow
                  key={it.key}
                  first={!g.section && i === 0}
                  label={it.label}
                  hint={`${it.hidesPageOnly ? `${HIDES_PAGE_NOTE} ` : ''}${it.description}${sectionOff ? ` Off with ${g.title}.` : ''}`}
                  testID={`settings-feature-${it.key}`}
                >
                  <OnOffTrack
                    testID={`settings-feature-${it.key}-switch`}
                    value={!featureOff(modules.off, it.key)}
                    disabled={locked || sectionOff}
                    onChange={(on) => change(it.key, on)}
                  />
                </SettingsRow>
              ))}
            </Panel>
          </View>
        )
      })}

      <ModalSheet
        visible={presetResult !== null}
        onClose={() => setPresetResult(null)}
        title="Communication to Students Off"
        footer={<ModalBtn label="DONE" variant="secondary" onPress={() => setPresetResult(null)} />}
      >
        {presetResult !== null && presetResult.length === 0
          ? <ModalBody>Nothing changed: all of these were already off.</ModalBody>
          : <ModalBody>Turned off:</ModalBody>}
        {presetResult !== null && presetResult.length > 0 && (
          <BulletList testID="features-preset-list" items={presetResult.map((c) => labelOf(c.key))} />
        )}
        <ModalBody>Stays on:</ModalBody>
        <BulletList testID="features-preset-stays" items={presetStaysOn(presetOff)} />
        <ModalBody>You can turn any of these back on in this list. {TEAM_DECIDES_NOTE}</ModalBody>
      </ModalSheet>
    </View>
  )
}
