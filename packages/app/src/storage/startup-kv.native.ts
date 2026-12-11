import { openDatabaseSync, type SQLiteDatabase } from "expo-sqlite";
import type { StateStorage } from "zustand/middleware";

const DATABASE_NAME = "paseo-startup-kv.db";
const CREATE_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY NOT NULL, value TEXT)";

let db: SQLiteDatabase | null = null;
let cache: Map<string, string | null> | null = null;
let unavailable = false;

function ensureLoaded(): Map<string, string | null> | null {
  if (cache) return cache;
  if (unavailable) return null;
  try {
    db = openDatabaseSync(DATABASE_NAME);
    db.execSync(
      `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; ${CREATE_TABLE_SQL};`,
    );
    const rows = db.getAllSync<{ key: string; value: string | null }>("SELECT key, value FROM kv");
    const next = new Map<string, string | null>();
    for (const row of rows) {
      next.set(row.key, row.value);
    }
    cache = next;
    return next;
  } catch (error) {
    unavailable = true;
    console.warn("[StartupKv] Falling back to AsyncStorage:", error);
    return null;
  }
}

/**
 * Returns the mirrored startup value synchronously via JSI SQLite, or `undefined` if the key
 * has not been mirrored yet (in which case callers fall back to AsyncStorage).
 */
export function readStartupKvSync(key: string): string | null | undefined {
  const map = ensureLoaded();
  if (!map || !map.has(key)) return undefined;
  return map.get(key) ?? null;
}

export function writeStartupKv(key: string, value: string | null): void {
  const map = ensureLoaded();
  if (!map || !db) return;
  if (map.has(key) && map.get(key) === value) return;
  map.set(key, value);
  try {
    db.runSync("INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)", [key, value]);
  } catch (error) {
    console.warn(`[StartupKv] Failed to mirror key "${key}":`, error);
  }
}

/**
 * Wraps an async StateStorage (AsyncStorage) so reads hit the synchronous JSI SQLite mirror
 * when available and writes keep both stores in sync.
 */
export function createStartupKvMirroredStateStorage(backing: StateStorage): StateStorage {
  return {
    getItem: (name) => {
      const mirrored = readStartupKvSync(name);
      if (mirrored !== undefined) {
        return mirrored;
      }
      const result = backing.getItem(name);
      if (result && typeof (result as Promise<string | null>).then === "function") {
        return (result as Promise<string | null>).then((value) => {
          writeStartupKv(name, value);
          return value;
        });
      }
      writeStartupKv(name, result as string | null);
      return result;
    },
    setItem: (name, value) => {
      writeStartupKv(name, value);
      return backing.setItem(name, value);
    },
    removeItem: (name) => {
      writeStartupKv(name, null);
      return backing.removeItem(name);
    },
  };
}
