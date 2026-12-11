import { z } from "zod";
import type { PersistStorage, StateStorage, StorageValue } from "zustand/middleware";

export function createValidatedPersistStorage<State>(
  backingStorage: StateStorage,
  stateSchema: z.ZodType<State>,
  // Opt in only when callers preserve state references until values change.
  options: { skipUnchanged?: boolean; syncRead?: boolean } = {},
): PersistStorage<State> {
  const envelopeSchema = z.strictObject({
    state: stateSchema,
    version: z.number().int().nonnegative().optional(),
  });

  const accepted = new Map<string, StorageValue<State>>();
  const reading = new Set<string>();

  function parseEnvelopeSync(name: string, raw: string | null): StorageValue<State> | null {
    if (raw === null) return null;

    let decoded: unknown;
    try {
      decoded = JSON.parse(raw);
    } catch {
      void backingStorage.removeItem(name);
      return null;
    }

    const result = envelopeSchema.safeParse(decoded);
    if (!result.success) {
      void backingStorage.removeItem(name);
      return null;
    }
    return result.data;
  }

  async function readAsync(name: string): Promise<StorageValue<State> | null> {
    accepted.delete(name);
    reading.add(name);
    try {
      const raw = await backingStorage.getItem(name);
      if (raw === null) return null;

      let decoded: unknown;
      try {
        decoded = JSON.parse(raw);
      } catch {
        await backingStorage.removeItem(name);
        return null;
      }

      const result = envelopeSchema.safeParse(decoded);
      if (!result.success) {
        await backingStorage.removeItem(name);
        return null;
      }

      return result.data;
    } finally {
      reading.delete(name);
    }
  }

  return {
    getItem: (name) => {
      if (!options.syncRead) return readAsync(name);
      accepted.delete(name);
      reading.add(name);
      const rawOrPromise = backingStorage.getItem(name);
      if (rawOrPromise && typeof (rawOrPromise as Promise<string | null>).then === "function") {
        return (rawOrPromise as Promise<string | null>)
          .then(async (raw) => {
            if (raw === null) return null;
            let decoded: unknown;
            try {
              decoded = JSON.parse(raw);
            } catch {
              await backingStorage.removeItem(name);
              return null;
            }
            const result = envelopeSchema.safeParse(decoded);
            if (!result.success) {
              await backingStorage.removeItem(name);
              return null;
            }
            return result.data;
          })
          .finally(() => {
            reading.delete(name);
          });
      }
      try {
        return parseEnvelopeSync(name, rawOrPromise as string | null);
      } finally {
        reading.delete(name);
      }
    },
    setItem: async (name, value) => {
      // A store that changes before hydration settles writes the defaults it started with.
      // Hydration then merges the stored state in memory without writing it back, so that
      // write would replace the stored state until the next change.
      if (reading.has(name)) return;
      const previous = accepted.get(name);
      if (
        options.skipUnchanged &&
        previous &&
        previous.state === value.state &&
        previous.version === value.version
      )
        return;
      const result = envelopeSchema.safeParse(value);
      if (!result.success) {
        accepted.delete(name);
        await backingStorage.removeItem(name);
        return;
      }
      if (options.skipUnchanged) accepted.set(name, value);
      try {
        await backingStorage.setItem(name, JSON.stringify(result.data));
      } catch (error) {
        if (accepted.get(name) === value) accepted.delete(name);
        throw error;
      }
    },
    removeItem: (name) => {
      accepted.delete(name);
      return backingStorage.removeItem(name);
    },
  };
}
