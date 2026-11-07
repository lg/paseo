import type { TFunction } from "i18next";
import { buildStatusGroups } from "@/hooks/sidebar-status-view-model";
import {
  splitPinnedSidebarGroups,
  type PinnedSidebarGroups,
  type PinnedSidebarKeys,
} from "@/hooks/use-sidebar-pins";
import type {
  SidebarProjectEntry,
  SidebarWorkspaceEntry,
} from "@/hooks/use-sidebar-workspaces-list";
import {
  resolveSidebarProjectIconTargets,
  type SidebarProjectIconTarget,
} from "@/utils/sidebar-project-row-model";
import {
  buildSidebarShortcutSections,
  type SidebarShortcutModel,
  type SidebarShortcutSection,
} from "@/utils/sidebar-shortcuts";
import { statusWorkspaceGroups, type SidebarWorkspaceGroup } from "./sidebar-labels";

export interface SidebarProjection {
  pinnedGroups: PinnedSidebarGroups;
  workspaceGroups: SidebarWorkspaceGroup[];
  /**
   * The project icons this projection needs fetched, keyed by `projectViewKey`, one per project.
   * It sits here rather than beside `useProjectIcons` in the list because it is the same
   * `projects` the rows above are projected from, so a row can only ever ask for an icon this
   * list already covers.
   */
  projectIconTargets: SidebarProjectIconTarget[];
  shortcutModel: SidebarShortcutModel;
}

export interface SidebarProjectionInput {
  projects: SidebarProjectEntry[];
  /** Listed under Scheduled, so left out of the status groups and the shortcuts. */
  snoozedWorkspaces: readonly SidebarWorkspaceEntry[];
  pinnedKeys: PinnedSidebarKeys;
  pinnedWorkspaceOrder: string[];
  workspaceEntriesByKey: ReadonlyMap<string, SidebarWorkspaceEntry>;
  projectNamesByViewKey: Map<string, string>;
  pinnedCollapsed: boolean;
  collapsedWorkspaceGroupKeys: ReadonlySet<string>;
  t: TFunction;
}

export function buildSidebarProjection(input: SidebarProjectionInput): SidebarProjection {
  const pinnedGroups = splitPinnedSidebarGroups({
    projects: input.projects,
    keys: input.pinnedKeys,
    pinnedWorkspaceOrder: input.pinnedWorkspaceOrder,
  });
  const hiddenWorkspaceKeys = new Set([
    ...input.pinnedKeys.pinnedWorkspaceKeys,
    ...input.snoozedWorkspaces.map((workspace) => workspace.workspaceKey),
  ]);
  const unpinnedWorkspaces = Array.from(input.workspaceEntriesByKey.values()).filter(
    (workspace) => !hiddenWorkspaceKeys.has(workspace.workspaceKey),
  );
  // The same groups decide what the list shows and what the keyboard shortcuts walk, so the two
  // cannot disagree.
  const workspaceGroups = statusWorkspaceGroups(
    buildStatusGroups(unpinnedWorkspaces, input.projectNamesByViewKey, input.t),
  );

  const sections: SidebarShortcutSection[] = [];
  if (!input.pinnedCollapsed) {
    sections.push({ workspaces: pinnedGroups.pinnedChats });
  }
  sections.push(
    ...workspaceGroups.map((group) => ({
      workspaces: group.rows,
      collapsed: input.collapsedWorkspaceGroupKeys.has(group.key),
    })),
  );

  return {
    pinnedGroups,
    workspaceGroups,
    projectIconTargets: resolveSidebarProjectIconTargets(input.projects),
    shortcutModel: buildSidebarShortcutSections({ sections }),
  };
}
