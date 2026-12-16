import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { fileIdFrom, TEAM_FILE_LINK_SECONDS } from '../_shared/fileLink.ts'

Deno.test('a team file link lasts 5 minutes', () => {
  assertEquals(TEAM_FILE_LINK_SECONDS, 300)
})

Deno.test('fileIdFrom accepts only a uuid file_id', () => {
  const id = '0b5e7f2c-1d3a-4c8e-9f00-123456789abc'
  assertEquals(fileIdFrom({ file_id: id }), id)
  assertEquals(fileIdFrom({ file_id: id.toUpperCase() }), id)
  assertEquals(fileIdFrom({ file_id: '900040/x.pdf' }), null)
  assertEquals(fileIdFrom({ file_id: `${id}' or 1=1` }), null)
  assertEquals(fileIdFrom({ storage_path: '900040/x.pdf' }), null)
  assertEquals(fileIdFrom({ file_id: 5 }), null)
  assertEquals(fileIdFrom(null), null)
  assertEquals(fileIdFrom('x'), null)
})
