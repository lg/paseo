import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { z } from "zod";
import { workspaceLabelKey } from "@getpaseo/protocol/workspace-labels";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";

const SIDEBAR_VIEW_STORAGE_KEY = "sidebar-view";
const SIDEBAR_VIEW_STORE_VERSION = 8;

/**
 * The key standing for "this workspace carries no labels at all".
 *
 * `normalizeWorkspaceLabelName` trims, so no real label can ever normalize to the empty string
 * and nothing in `labels` can collide with it. That is the whole reason the empty string is the
 * choice: a sentinel like `"__unlabelled__"` would be a name a person is free to type.
 */
export const SIDEBAR_UNLABELLED_LABEL_KEY = "";

/**
 * What the sidebar's Labels page currently says.
 *
 * The labels pinned to, keyed by `workspaceLabelKey`: empty means "every label", non-empty
 * includes workspaces carrying any selected label.
 */
export interface SidebarLabelFilter {
  labels: string[];
}

export function hasActiveSidebarLabelFilter(filter: SidebarLabelFilter): boolean {
  return filter.labels.length > 0;
}

interface SidebarViewStoreState {
  showBackground: boolean;
  labelFilter: SidebarLabelFilter;
  toggleBackground: () => void;
  focusHost: (serverId: string) => void;
  toggleLabelFilter: (name: string) => void;
  clearLabelFilter: () => void;
  reconcileLabelFilter: (labels: readonly string[]) => void;
}

interface SidebarViewPersistedState {
  showBackground: boolean;
  labelFilter: SidebarLabelFilter;
}

const SidebarLabelFilterSchema = z.object({
  labels: z.array(z.string()),
});
// Not strict: state written before grouping, sorting and the host and project filters were removed
// still carries those keys, and a strict schema would throw the whole entry away over them.
const SidebarViewPersistedStateSchema = z.object({
  showBackground: z.boolean().optional(),
  labelFilter: SidebarLabelFilterSchema.optional(),
});

export function migrateSidebarViewState(persistedState: unknown): SidebarViewPersistedState {
  const result = SidebarViewPersistedStateSchema.safeParse(persistedState);
  if (!result.success) {
    return { showBackground: false, labelFilter: emptyLabelFilter() };
  }
  const state = result.data;
  return {
    showBackground: state.showBackground ?? false,
    labelFilter: state.labelFilter
      ? normalizeSidebarLabelFilter(state.labelFilter)
      : emptyLabelFilter(),
  };
}

/**
 * Re-keys a persisted filter through `workspaceLabelKey`, so the invariant on `labels` holds for
 * state that was written by an older build of this page rather than by the current one.
 */
function normalizeSidebarLabelFilter(filter: SidebarLabelFilter): SidebarLabelFilter {
  const labels = new Set(filter.labels.map(workspaceLabelKey));
  return { labels: [...labels] };
}

export const useSidebarViewStore = create<SidebarViewStoreState>()(
  persist(
    (set) => ({
      showBackground: false,
      labelFilter: emptyLabelFilter(),
      toggleBackground: () => set((state) => ({ showBackground: !state.showBackground })),
      // An explicit navigation target must not be hidden by another host's facets.
      focusHost: () => set({ labelFilter: emptyLabelFilter() }),
      toggleLabelFilter: (name) =>
        set((state) => {
          const key = workspaceLabelKey(name);
          const labels = state.labelFilter.labels.includes(key)
            ? state.labelFilter.labels.filter((label) => label !== key)
            : [...state.labelFilter.labels, key];
          return { labelFilter: { ...state.labelFilter, labels } };
        }),
      clearLabelFilter: () => set({ labelFilter: emptyLabelFilter() }),
      reconcileLabelFilter: (labels) =>
        set((state) => {
          const available = new Set(labels.map(workspaceLabelKey));
          const next = state.labelFilter.labels.filter(
            (label) => label === SIDEBAR_UNLABELLED_LABEL_KEY || available.has(label),
          );
          if (next.length === state.labelFilter.labels.length) return state;
          return { labelFilter: { labels: next } };
        }),
    }),
    {
      name: SIDEBAR_VIEW_STORAGE_KEY,
      version: SIDEBAR_VIEW_STORE_VERSION,
      storage: createValidatedPersistStorage(AsyncStorage, SidebarViewPersistedStateSchema),
      partialize: (state) => ({
        showBackground: state.showBackground ?? false,
        labelFilter: state.labelFilter,
      }),
      migrate: migrateSidebarViewState,
    },
  ),
);

function emptyLabelFilter(): SidebarLabelFilter {
  return { labels: [] };
}
