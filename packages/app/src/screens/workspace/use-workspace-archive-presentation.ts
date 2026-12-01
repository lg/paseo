import { useMemo, useState } from "react";
import { collectAllPanes, type WorkspaceLayout } from "@/stores/workspace-layout-store";
import type { WorkspaceDescriptor } from "@/stores/session-store";
import { useIsWorkspaceRestoring } from "@/workspace-recovery/restoring-workspaces";
import {
  resolveWorkspaceArchivePresentation,
  type WorkspaceArchivePresentation,
  type WorkspaceRouteState,
} from "@/screens/workspace/workspace-route-state";

function countVisibleMainPanes(
  layout: WorkspaceLayout | null,
  explorerSidebarPaneId: string | null,
): boolean {
  if (!layout) return false;
  let visibleMainPanes = 0;
  for (const pane of collectAllPanes(layout.root)) {
    if (pane.id === explorerSidebarPaneId) continue;
    visibleMainPanes += 1;
    if (visibleMainPanes > 1) return true;
  }
  return false;
}

function shouldUpdateRetainedWorkspace(
  current: { scopeKey: string; workspace: WorkspaceDescriptor } | null,
  scopeKey: string,
  next: WorkspaceDescriptor,
): boolean {
  if (!current || current.scopeKey !== scopeKey) return true;
  return (
    current.workspace.name !== next.name ||
    current.workspace.projectDisplayName !== next.projectDisplayName ||
    current.workspace.workspaceDirectory !== next.workspaceDirectory ||
    current.workspace.scripts.length !== next.scripts.length
  );
}

/**
 * Retains the last live workspace snapshot for header stability during an out-of-band archive
 * check, without forcing re-renders on unrelated workspace status refreshes.
 */
export function useRetainedLiveWorkspace(input: {
  serverId: string;
  workspaceId: string;
  workspace: WorkspaceDescriptor | null;
  hasHydratedWorkspaces: boolean;
  isPendingStartupRestore: boolean;
  routeStateKind: WorkspaceRouteState["kind"];
}): {
  hadLiveWorkspace: boolean;
  headerWorkspaceDescriptor: WorkspaceDescriptor | null;
  headerWorkspaceDirectory: string | null;
} {
  const scopeKey = `${input.serverId}:${input.workspaceId}`;
  const [retained, setRetained] = useState<{
    scopeKey: string;
    workspace: WorkspaceDescriptor;
  } | null>(null);

  if (
    input.hasHydratedWorkspaces &&
    !input.isPendingStartupRestore &&
    input.workspace !== null &&
    shouldUpdateRetainedWorkspace(retained, scopeKey, input.workspace)
  ) {
    setRetained({ scopeKey, workspace: input.workspace });
  } else if (retained !== null && retained.scopeKey !== scopeKey) {
    setRetained(null);
  }

  const hadLiveWorkspace = retained?.scopeKey === scopeKey;
  const isSettlingHeader =
    hadLiveWorkspace &&
    ((input.workspace !== null && input.workspace.archivingAt !== null) ||
      (input.workspace === null && input.routeStateKind === "loading"));
  const headerWorkspaceDescriptor =
    input.workspace ?? (isSettlingHeader ? (retained?.workspace ?? null) : null);
  return {
    hadLiveWorkspace,
    headerWorkspaceDescriptor,
    headerWorkspaceDirectory: headerWorkspaceDescriptor?.workspaceDirectory || null,
  };
}

/**
 * Coordinates the in-place archive presentation for a live workspace screen so an open agent
 * thread stays mounted while archiving, recovery checking, and restoring.
 */
export function useWorkspaceArchivePresentation(input: {
  serverId: string;
  workspaceId: string;
  hadLiveWorkspace: boolean;
  workspace: WorkspaceDescriptor | null;
  routeState: WorkspaceRouteState;
  focusedPaneAgentId: string | null;
  workspaceLayout: WorkspaceLayout | null;
  explorerSidebarPaneId: string | null;
}): {
  archivePresentation: WorkspaceArchivePresentation;
  suppressGateShell: boolean;
  isArchiveSettling: boolean;
  isArchivedInPlace: boolean;
  containerTestId: string | undefined;
  shouldSkipTabReconcile: boolean;
} {
  const isWorkspaceRestoring = useIsWorkspaceRestoring(input.serverId, input.workspaceId);
  const workspaceHasMultiplePanes = useMemo(
    () => countVisibleMainPanes(input.workspaceLayout, input.explorerSidebarPaneId),
    [input.explorerSidebarPaneId, input.workspaceLayout],
  );
  const archivePresentation = resolveWorkspaceArchivePresentation({
    hadLiveWorkspace: input.hadLiveWorkspace,
    hasActiveWorkspace: input.workspace !== null,
    isWorkspaceArchiving: input.workspace?.archivingAt != null,
    routeState: input.routeState,
    focusedPaneAgentId: input.focusedPaneAgentId,
    workspaceHasMultiplePanes,
  });
  const isArchivedInPlace = archivePresentation === "archived";
  return {
    archivePresentation,
    suppressGateShell: archivePresentation !== "none",
    isArchiveSettling: archivePresentation === "settling",
    isArchivedInPlace,
    containerTestId: isArchivedInPlace ? "archived-workspace-agent-view" : undefined,
    shouldSkipTabReconcile:
      input.workspace === null || input.workspace.archivingAt !== null || isWorkspaceRestoring,
  };
}
