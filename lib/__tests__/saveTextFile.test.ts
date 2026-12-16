import { Alert, Platform } from 'react-native'
import { saveTextFile } from '../saveTextFile'

declare const require: any, process: any
const fs = require('fs')

it('a phone is told where to download instead of crashing on browser-only calls', () => {
  const before = Platform.OS
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const make = (URL as any).createObjectURL
  ;(URL as any).createObjectURL = undefined
  try {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })
    expect(() => saveTextFile('a.csv', 'x')).not.toThrow()
    expect(alert).toHaveBeenCalledTimes(1)
  } finally {
    Object.defineProperty(Platform, 'OS', { value: before, configurable: true })
    ;(URL as any).createObjectURL = make
    alert.mockRestore()
  }
})

it('the CSV exports go through it', () => {
  for (const f of ['app/(app)/(team)/hours.tsx', 'app/(app)/pit-data.tsx', 'app/(app)/projects.tsx', 'app/(app)/scouting-data.tsx']) {
    const s = fs.readFileSync(`${process.cwd()}/${f}`, 'utf8')
    expect([f, /createObjectURL/.test(s), /saveTextFile\(/.test(s)]).toEqual([f, false, true])
  }
})
