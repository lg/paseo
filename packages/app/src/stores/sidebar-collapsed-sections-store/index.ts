import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";
import {
  type CollapsedProjectsState,
  type PersistedCollapsedProjects,
  mergePersistedCollapsedProjects,
  PersistedCollapsedProjectsSchema,
  serializeCollapsedProjects,
  setProjectCollapsed,
  toggleArchivedExpanded,
  togglePinnedCollapsed,
  toggleScheduledExpanded,
  toggleProjectCollapsed,
  toggleWorkspaceGroupCollapsed,
} from "./state";

interface SidebarCollapsedSectionsState extends CollapsedProjectsState {
  toggleProjectCollapsed: (projectKey: string) => void;
  setProjectCollapsed: (projectKey: string, collapsed: boolean) => void;
  toggleWorkspaceGroupCollapsed: (workspaceGroupKey: string) => void;
  togglePinnedCollapsed: () => void;
  toggleArchivedExpanded: () => void;
  toggleScheduledExpanded: () => void;
  /** Set by an unarchive, until the Archived drawer slides itself closed. Not persisted. */
  archivedCloseRequested: boolean;
  requestArchivedClose: () => void;
  clearArchivedCloseRequest: () => void;
  /** Set by a press on a heat map day, until the Archived drawer starts to slide open. Not persisted. */
  archivedOpenRequested: boolean;
  clearArchivedOpenRequest: () => void;
  /** The day that press asked for, until the open drawer has scrolled to it. Not persisted. */
  archivedRevealDay: ArchivedRevealDay | null;
  revealArchivedDay: (day: ArchivedRevealDay) => void;
  clearArchivedRevealDay: () => void;
}

export interface ArchivedRevealDay {
  /** An `archivedDayKey`. */
  key: string;
  /** Archived workspaces from that day through today, which the drawer loads to reach it. */
  rowCount: number;
}

export const useSidebarCollapsedSectionsStore = create<SidebarCollapsedSectionsState>()(
  persist<SidebarCollapsedSectionsState, [], [], PersistedCollapsedProjects>(
    (set) => ({
      collapsedProjectKeys: new Set(),
      collapsedWorkspaceGroupKeys: new Set(),
      collapsedPinned: false,
      archivedExpanded: false,
      scheduledExpanded: false,
      toggleProjectCollapsed: (projectKey) =>
        set((state) => toggleProjectCollapsed(state, projectKey)),
      setProjectCollapsed: (projectKey, collapsed) =>
        set((state) => setProjectCollapsed(state, projectKey, collapsed)),
      toggleWorkspaceGroupCollapsed: (workspaceGroupKey) =>
        set((state) => toggleWorkspaceGroupCollapsed(state, workspaceGroupKey)),
      togglePinnedCollapsed: () => set((state) => togglePinnedCollapsed(state)),
      toggleArchivedExpanded: () => set((state) => toggleArchivedExpanded(state)),
      toggleScheduledExpanded: () => set((state) => toggleScheduledExpanded(state)),
      archivedCloseRequested: false,
      requestArchivedClose: () => set({ archivedCloseRequested: true }),
      clearArchivedCloseRequest: () => set({ archivedCloseRequested: false }),
      archivedOpenRequested: false,
      clearArchivedOpenRequest: () => set({ archivedOpenRequested: false }),
      archivedRevealDay: null,
      revealArchivedDay: (day) => set({ archivedOpenRequested: true, archivedRevealDay: day }),
      clearArchivedRevealDay: () => set({ archivedRevealDay: null }),
    }),
    {
      name: "sidebar-collapsed-sections",
      storage: createValidatedPersistStorage(AsyncStorage, PersistedCollapsedProjectsSchema),
      partialize: (state) => serializeCollapsedProjects(state),
      merge: (persistedState, currentState) =>
        mergePersistedCollapsedProjects(persistedState, currentState),
    },
  ),
);
