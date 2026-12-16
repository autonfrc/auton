// The app asks people to close and reopen it only when the server's minimum
// build is above its own (migration 191). Offline or an error never prompts.
const mockRpc = jest.fn()
jest.mock('../supabase', () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a) } }))
import { APP_BUILD, appIsOutdated, UPDATE_TEXT } from '../appVersion'

describe('appIsOutdated', () => {
  beforeEach(() => mockRpc.mockReset())
  it('is false when the server needs this build or older', async () => {
    mockRpc.mockResolvedValue({ data: APP_BUILD, error: null })
    await expect(appIsOutdated()).resolves.toBe(false)
  })
  it('is true when the server needs a newer build', async () => {
    mockRpc.mockResolvedValue({ data: APP_BUILD + 1, error: null })
    await expect(appIsOutdated()).resolves.toBe(true)
  })
  it('never prompts on an error or with no network', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'x' } })
    await expect(appIsOutdated()).resolves.toBe(false)
    mockRpc.mockRejectedValue(new Error('Failed to fetch'))
    await expect(appIsOutdated()).resolves.toBe(false)
  })
  it('uses the owner-approved wording', () => {
    expect(UPDATE_TEXT).toBe('Update AUTON: close and reopen the app')
  })
})
