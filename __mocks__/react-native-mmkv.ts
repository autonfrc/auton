// Jest: an in-memory MMKV (the real one needs the native Nitro module).
type Value = string | number | boolean | ArrayBuffer
const instances = new Map<string, Map<string, Value>>()

export function createMMKV(config?: { id?: string }) {
  const id = config?.id ?? 'mmkv.default'
  if (!instances.has(id)) instances.set(id, new Map())
  const m = instances.get(id)!
  return {
    set: (k: string, v: Value) => { m.set(k, v) },
    getString: (k: string) => { const v = m.get(k); return typeof v === 'string' ? v : undefined },
    getNumber: (k: string) => { const v = m.get(k); return typeof v === 'number' ? v : undefined },
    getBoolean: (k: string) => { const v = m.get(k); return typeof v === 'boolean' ? v : undefined },
    contains: (k: string) => m.has(k),
    remove: (k: string) => m.delete(k),
    getAllKeys: () => [...m.keys()],
    clearAll: () => m.clear(),
  }
}

/** Test helper: empty every instance. */
export function __resetAllMMKV() { instances.clear() }
