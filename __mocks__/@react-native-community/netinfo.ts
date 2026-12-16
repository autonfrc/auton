// Jest: NetInfo without its native module. Online by default; a test can call
// __setNetInfo({ isConnected: false }) to go offline (listeners are told).
type State = { isConnected: boolean | null; isInternetReachable: boolean | null }
let state: State = { isConnected: true, isInternetReachable: true }
const listeners = new Set<(s: State) => void>()

export function __setNetInfo(s: Partial<State>) {
  state = { ...state, ...s }
  for (const l of listeners) l(state)
}

const NetInfo = {
  fetch: () => Promise.resolve(state),
  addEventListener: (l: (s: State) => void) => { listeners.add(l); l(state); return () => { listeners.delete(l) } },
}
export default NetInfo
export type NetInfoState = State
