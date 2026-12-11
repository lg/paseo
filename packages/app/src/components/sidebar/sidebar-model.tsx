import { useTranslation } from "react-i18next";
import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  useSidebarWorkspacesList,
  type SidebarProjectEntry,
  type SidebarWorkspaceEntry,
  type SidebarWorkspacesListResult,
} from "@/hooks/use-sidebar-workspaces-list";
import { useSidebarWorkspaceEntries } from "@/hooks/use-sidebar-workspace-entries";
import { usePinnedSidebarKeys, type PinnedSidebarGroups } from "@/hooks/use-sidebar-pins";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { hasActiveSidebarLabelFilter, useSidebarViewStore } from "@/stores/sidebar-view-store";
import { useSidebarOrderStore } from "@/stores/sidebar-order-store";
import type { SidebarShortcutModel } from "@/utils/sidebar-shortcuts";
import { buildSidebarProjection } from "./sidebar-projection";
import {
  resolveSidebarProjectIconTargets,
  type SidebarProjectIconTarget,
} from "@/utils/sidebar-project-row-model";
import { filterWorkspacesByLabels, type SidebarWorkspaceGroup } from "./sidebar-labels";
import {
  hasAuthoritativeWorkspaceLabelCatalog,
  useWorkspaceLabelProjection,
} from "@/workspace-labels";
import { isWorkspaceSnoozed, nextSnoozeWakeTime } from "@/workspace/snooze";

/** setTimeout fires at once past ~24.8 days, so long snoozes re-arm daily instead. */
const MAX_SNOOZE_TIMER_MS = 24 * 60 * 60 * 1000;

interface SidebarModel extends SidebarWorkspacesListResult {
  workspaceEntriesByKey: ReadonlyMap<string, SidebarWorkspaceEntry>;
  /**
   * Every project across hosts, before sidebar visibility filters (background visibility, label
   * filter) narrow `projects`. Used by the `+` launcher and by Scheduled/Archived drawers so
   * filtering workspaces out of the sidebar does not drop a project or its host badge.
   */
  allProjects: SidebarProjectEntry[];
  allProjectIconTargets: SidebarProjectIconTarget[];
  hasProjectsBeforeFilter: boolean;
  workspaceGroups: SidebarWorkspaceGroup[];
  /** Done workspaces snoozed until a time still ahead, soonest first. Listed under Scheduled. */
  snoozedWorkspaces: SidebarWorkspaceEntry[];
  projectIconTargets: SidebarProjectIconTarget[];
  pinnedGroups: PinnedSidebarGroups;
  shortcutModel: SidebarShortcutModel;
}

const SidebarModelContext = createContext<SidebarModel | null>(null);

export function SidebarModelProvider({
  active,
  keyboardNavigationActive = false,
  children,
}: {
  active?: boolean;
  keyboardNavigationActive?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const modelActive = active !== false || keyboardNavigationActive;
  const list = useSidebarWorkspacesList({ enabled: modelActive });
  const showBackground = useSidebarViewStore((state) => state.showBackground);
  const labelFilter = useSidebarViewStore((state) => state.labelFilter);
  const reconcileLabelFilter = useSidebarViewStore((state) => state.reconcileLabelFilter);
  const { hosts: labelHosts } = useWorkspaceLabelProjection();
  const collapsedWorkspaceGroupKeys = useSidebarCollapsedSectionsStore(
    (state) => state.collapsedWorkspaceGroupKeys,
  );
  const pinnedCollapsed = useSidebarCollapsedSectionsStore((state) => state.collapsedPinned);
  const pinnedWorkspaceOrder = useSidebarOrderStore((state) => state.pinnedWorkspaceOrder);
  const availableLabelNames = useMemo(
    () => labelHosts.flatMap((host) => host.labels.map((label) => label.name)),
    [labelHosts],
  );
  const hasAuthoritativeLabelCatalog = hasAuthoritativeWorkspaceLabelCatalog(labelHosts);
  useEffect(() => {
    if (!hasAuthoritativeLabelCatalog) return;
    reconcileLabelFilter(availableLabelNames);
  }, [availableLabelNames, hasAuthoritativeLabelCatalog, reconcileLabelFilter]);
  const hasActiveLabelFilter = hasActiveSidebarLabelFilter(labelFilter);
  const workspaceEntriesByKey = useSidebarWorkspaceEntries(list.workspacePlacements, modelActive);
  const filteredWorkspaceEntriesByKey = useMemo(() => {
    const filtered = filterWorkspacesByLabels({
      workspaces: [...workspaceEntriesByKey.values()].filter(
        (workspace) => showBackground || !workspace.background,
      ),
      ...labelFilter,
    });
    return new Map(filtered.map((workspace) => [workspace.workspaceKey, workspace]));
  }, [showBackground, labelFilter, workspaceEntriesByKey]);
  const visibleWorkspaceKeys = useMemo(
    () => new Set(filteredWorkspaceEntriesByKey.keys()),
    [filteredWorkspaceEntriesByKey],
  );
  // A project the filters empty has nothing left to show.
  const filteredProjects = useMemo(() => {
    if (!hasActiveLabelFilter && showBackground) return list.projects;
    return list.projects.flatMap((project) => {
      const workspaces = project.workspaces.filter((workspace) =>
        visibleWorkspaceKeys.has(workspace.workspaceKey),
      );
      return workspaces.length > 0 || (!hasActiveLabelFilter && project.workspaces.length === 0)
        ? [workspaces.length === project.workspaces.length ? project : { ...project, workspaces }]
        : [];
    });
  }, [showBackground, hasActiveLabelFilter, list.projects, visibleWorkspaceKeys]);
  const pinnedKeys = usePinnedSidebarKeys(filteredProjects);
  const snoozeNow = useSnoozeClock(filteredWorkspaceEntriesByKey);
  const snoozedWorkspaces = useMemo(
    () =>
      [...filteredWorkspaceEntriesByKey.values()]
        .filter((workspace) => isWorkspaceSnoozed(workspace, snoozeNow))
        .sort((left, right) => {
          const leftAt = left.snoozedUntil
            ? Date.parse(left.snoozedUntil)
            : Number.POSITIVE_INFINITY;
          const rightAt = right.snoozedUntil
            ? Date.parse(right.snoozedUntil)
            : Number.POSITIVE_INFINITY;
          if (leftAt !== rightAt) return leftAt - rightAt;
          return left.name.localeCompare(right.name);
        }),
    [filteredWorkspaceEntriesByKey, snoozeNow],
  );
  const projectionInput = useMemo(
    () => ({
      projects: filteredProjects,
      snoozedWorkspaces,
      pinnedKeys,
      pinnedWorkspaceOrder,
      workspaceEntriesByKey: filteredWorkspaceEntriesByKey,
      projectNamesByViewKey: list.projectNamesByViewKey,
      pinnedCollapsed,
      collapsedWorkspaceGroupKeys,
      t,
    }),
    [
      collapsedWorkspaceGroupKeys,
      list.projectNamesByViewKey,
      filteredProjects,
      snoozedWorkspaces,
      pinnedCollapsed,
      pinnedKeys,
      pinnedWorkspaceOrder,
      filteredWorkspaceEntriesByKey,
      t,
    ],
  );
  const projection = useMemo(() => buildSidebarProjection(projectionInput), [projectionInput]);
  const allProjectIconTargets = useMemo(
    () => resolveSidebarProjectIconTargets(list.projects),
    [list.projects],
  );
  const value = useMemo(
    () => ({
      ...list,
      projects: filteredProjects,
      allProjects: list.projects,
      allProjectIconTargets,
      hasProjectsBeforeFilter: list.projects.length > 0,
      workspaceEntriesByKey: filteredWorkspaceEntriesByKey,
      workspaceGroups: projection.workspaceGroups,
      snoozedWorkspaces,
      projectIconTargets: projection.projectIconTargets,
      pinnedGroups: projection.pinnedGroups,
      shortcutModel: projection.shortcutModel,
    }),
    [
      list,
      filteredProjects,
      allProjectIconTargets,
      projection,
      filteredWorkspaceEntriesByKey,
      snoozedWorkspaces,
    ],
  );

  return <SidebarModelContext.Provider value={value}>{children}</SidebarModelContext.Provider>;
}

/**
 * The time snoozes are judged against. It moves only when the next snooze wakes, so the sidebar
 * re-projects then and not every minute.
 */
function useSnoozeClock(workspaces: ReadonlyMap<string, SidebarWorkspaceEntry>): Date {
  const [now, setNow] = useState(() => new Date());
  const nextWake = useMemo(() => nextSnoozeWakeTime(workspaces.values(), now), [workspaces, now]);
  useEffect(() => {
    if (nextWake === null) return;
    const delay = Math.min(Math.max(0, nextWake - Date.now()), MAX_SNOOZE_TIMER_MS);
    const timer = setTimeout(() => setNow(new Date()), delay);
    return () => clearTimeout(timer);
  }, [nextWake]);
  return now;
}

export function useSidebarModel(): SidebarModel {
  const model = useContext(SidebarModelContext);
  if (!model) throw new Error("SidebarModelProvider is required");
  return model;
}
