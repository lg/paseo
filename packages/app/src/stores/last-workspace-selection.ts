import { z } from "zod";

export interface ActiveWorkspaceSelection {
  serverId: string;
  workspaceId: string;
}

export const LAST_WORKSPACE_SELECTION_STORAGE_KEY = "paseo:last-workspace-route-selection";

export interface LastWorkspaceSelectionStorage {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  clear(): Promise<void>;
}

const ActiveWorkspaceSelectionSchema: z.ZodType<ActiveWorkspaceSelection> = z.strictObject({
  serverId: z.string().trim().min(1),
  workspaceId: z.string().trim().min(1),
});

function normalizeWorkspaceSelection(input: unknown): ActiveWorkspaceSelection | null {
  const result = ActiveWorkspaceSelectionSchema.safeParse(input);
  return result.success ? result.data : null;
}

export function parseStoredWorkspaceSelection(
  stored: string | null,
): ActiveWorkspaceSelection | null {
  if (!stored) {
    return null;
  }
  try {
    return normalizeWorkspaceSelection(JSON.parse(stored));
  } catch {
    return null;
  }
}

let preloadedRawSelection: { raw: string | null } | null = null;
const preloadedSelectionListeners = new Set<(raw: string | null) => void>();

/**
 * Feeds the raw AsyncStorage value already fetched by host-runtime boot directly into the
 * workspace selection store so cold-start routing never waits for a second AsyncStorage read.
 */
export function seedLastWorkspaceSelectionFromRaw(raw: string | null): void {
  preloadedRawSelection = { raw };
  for (const listener of preloadedSelectionListeners) {
    listener(raw);
  }
}

export function createLastWorkspaceSelectionStore(
  storage: LastWorkspaceSelectionStorage,
  options?: { acceptPreloadedSeed?: boolean },
) {
  const initialPreload = options?.acceptPreloadedSeed ? preloadedRawSelection : null;
  let selection: ActiveWorkspaceSelection | null = initialPreload
    ? parseStoredWorkspaceSelection(initialPreload.raw)
    : null;
  let hydrated = initialPreload !== null;
  let hydrationPromise: Promise<void> | null = initialPreload ? Promise.resolve() : null;
  let revision = 0;
  const listeners = new Set<() => void>();

  if (options?.acceptPreloadedSeed && !hydrated) {
    const onSeed = (raw: string | null) => {
      preloadedSelectionListeners.delete(onSeed);
      if (hydrated) return;
      if (revision === 0) {
        selection = parseStoredWorkspaceSelection(raw);
        if (raw !== null && selection === null) {
          void storage.clear().catch(() => {});
        }
      }
      hydrated = true;
      hydrationPromise = Promise.resolve();
      notifyListeners();
    };
    preloadedSelectionListeners.add(onSeed);
  }

  function notifyListeners() {
    for (const listener of listeners) {
      listener();
    }
  }

  function remember(next: ActiveWorkspaceSelection) {
    const normalized = normalizeWorkspaceSelection(next);
    if (!normalized) {
      return;
    }
    if (
      selection?.serverId === normalized.serverId &&
      selection.workspaceId === normalized.workspaceId
    ) {
      return;
    }
    selection = normalized;
    revision += 1;
    notifyListeners();
    // workspaceId is opaque; do not parse this persisted selection back into a path.
    void storage.write(JSON.stringify(normalized)).catch(() => {});
  }

  function clear(expected?: ActiveWorkspaceSelection) {
    if (expected) {
      const normalized = normalizeWorkspaceSelection(expected);
      if (
        !normalized ||
        selection?.serverId !== normalized.serverId ||
        selection.workspaceId !== normalized.workspaceId
      ) {
        return;
      }
    } else if (selection === null) {
      return;
    }
    selection = null;
    revision += 1;
    notifyListeners();
    void storage.clear().catch(() => {});
  }

  function hydrate(): Promise<void> {
    if (hydrationPromise) {
      return hydrationPromise;
    }
    const hydrationRevision = revision;
    hydrationPromise = storage
      .read()
      .then((stored) => {
        if (revision === hydrationRevision) {
          selection = parseStoredWorkspaceSelection(stored);
          if (stored !== null && selection === null) {
            void storage.clear().catch(() => {});
          }
        }
        return undefined;
      })
      .catch(() => {
        if (revision === hydrationRevision) {
          selection = null;
        }
      })
      .finally(() => {
        hydrated = true;
        notifyListeners();
      });
    return hydrationPromise;
  }

  return {
    clear,
    getSelection: () => selection,
    hydrate,
    isHydrated: () => hydrated,
    remember,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
