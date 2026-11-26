import { useSyncExternalStore } from "react";
import type { WorkspaceRouteState } from "@/screens/workspace/workspace-route-state";
import type { ActiveWorkspaceSelection } from "@/stores/last-workspace-selection";

function selectionsMatch(
  left: ActiveWorkspaceSelection | null,
  right: ActiveWorkspaceSelection | null,
): boolean {
  return (
    left !== null &&
    right !== null &&
    left.serverId === right.serverId &&
    left.workspaceId === right.workspaceId
  );
}

export function createStartupWorkspaceRestoreStore() {
  let pending: ActiveWorkspaceSelection | null = null;
  const listeners = new Set<() => void>();

  function notify() {
    for (const listener of listeners) {
      listener();
    }
  }

  function mark(selection: ActiveWorkspaceSelection) {
    if (selectionsMatch(pending, selection)) {
      return;
    }
    pending = { serverId: selection.serverId, workspaceId: selection.workspaceId };
    notify();
  }

  function clear(expected?: ActiveWorkspaceSelection) {
    if (pending === null) {
      return;
    }
    if (expected && !selectionsMatch(pending, expected)) {
      return;
    }
    pending = null;
    notify();
  }

  function isPending(serverId: string, workspaceId: string): boolean {
    return pending !== null && pending.serverId === serverId && pending.workspaceId === workspaceId;
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return {
    mark,
    clear,
    isPending,
    getPending: () => pending,
    subscribe,
  };
}

export type StartupWorkspaceRestoreOutcome = "none" | "confirm" | "redirect";

/**
 * Decides what to do once a host's live workspace directory has hydrated for a workspace route
 * that launch reopened from the local cache.
 */
export function resolveStartupWorkspaceRestoreOutcome(input: {
  isPendingStartupRestore: boolean;
  hasHydratedWorkspaces: boolean;
  workspaceExists: boolean;
  routeStateKind: WorkspaceRouteState["kind"];
}): StartupWorkspaceRestoreOutcome {
  if (!input.isPendingStartupRestore || !input.hasHydratedWorkspaces) {
    return "none";
  }
  if (input.workspaceExists) {
    return "confirm";
  }
  if (input.routeStateKind === "missing") {
    return "redirect";
  }
  return "none";
}

const startupWorkspaceRestoreStore = createStartupWorkspaceRestoreStore();

export function markPendingStartupWorkspaceRestore(selection: ActiveWorkspaceSelection): void {
  startupWorkspaceRestoreStore.mark(selection);
}

export function clearPendingStartupWorkspaceRestore(expected?: ActiveWorkspaceSelection): void {
  startupWorkspaceRestoreStore.clear(expected);
}

export function isPendingStartupWorkspaceRestore(serverId: string, workspaceId: string): boolean {
  return startupWorkspaceRestoreStore.isPending(serverId, workspaceId);
}

export function useIsPendingStartupWorkspaceRestore(
  serverId: string,
  workspaceId: string,
): boolean {
  return useSyncExternalStore(
    startupWorkspaceRestoreStore.subscribe,
    () => startupWorkspaceRestoreStore.isPending(serverId, workspaceId),
    () => startupWorkspaceRestoreStore.isPending(serverId, workspaceId),
  );
}
