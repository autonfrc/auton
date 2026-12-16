import { Alert, Platform } from 'react-native'

/**
 * Downloads a text file made in the app (the CSV exports). Browsers only: a phone app has no
 * createObjectURL or document, and calling them crashed it (Test Lab, 2026-12-01), so there it
 * says where the file can be downloaded instead.
 */
export function saveTextFile(name: string, text: string, type = 'text/csv'): void {
  if (Platform.OS !== 'web') {
    Alert.alert('Download on the website', 'Files can be exported at app.autonfrc.com.')
    return
  }
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}
