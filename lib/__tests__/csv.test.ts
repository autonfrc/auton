import { csvCell } from '../csv'

describe('csvCell – formula injection', () => {
  test.each([
    ['=HYPERLINK("http://x","y")', `"'=HYPERLINK(""http://x"",""y"")"`],
    ['+1+1', `"'+1+1"`],
    ['-2+3', `"'-2+3"`],
    ['@SUM(A1)', `"'@SUM(A1)"`],
    ['\tcmd', `"'\tcmd"`],
    ['\rcmd', `"'\rcmd"`],
  ])('neutralises %j', (input, expected) => {
    expect(csvCell(input)).toBe(expected)
  })

  test('leaves plain numbers alone, including negatives', () => {
    expect(csvCell('-3')).toBe('"-3"')
    expect(csvCell('+2.5')).toBe('"+2.5"')
    expect(csvCell(42)).toBe('"42"')
  })

  test('leaves ordinary text alone and only quotes it', () => {
    expect(csvCell('Alice')).toBe('"Alice"')
    expect(csvCell('Meeting -- build day')).toBe('"Meeting -- build day"')
    expect(csvCell("O'Brien")).toBe(`"O'Brien"`)
  })

  test('escapes embedded quotes and keeps commas/newlines in one cell', () => {
    expect(csvCell('say "hi", ok\nbye')).toBe('"say ""hi"", ok\nbye"')
  })

  test('null and undefined become an empty cell', () => {
    expect(csvCell(null)).toBe('""')
    expect(csvCell(undefined)).toBe('""')
  })
})
