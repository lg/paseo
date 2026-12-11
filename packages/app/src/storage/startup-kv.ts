import type { StateStorage } from "zustand/middleware";

/**
 * Synchronous startup KV mirror. On web/tests, returns undefined so callers read their
 * backing storage directly; on native (`.native.ts`), backed by JSI `expo-sqlite` so
 * cold-start critical keys resolve synchronously without waiting on the AsyncStorage queue.
 */
export function readStartupKvSync(_key: string): string | null | undefined {
  return undefined;
}

export function writeStartupKv(_key: string, _value: string | null): void {
  // No-op on web/test environments.
}

export function createStartupKvMirroredStateStorage(backing: StateStorage): StateStorage {
  return backing;
}
