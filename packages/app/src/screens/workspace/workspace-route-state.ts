import type { HostRuntimeConnectionStatus } from "@/runtime/host-runtime";
import type { WorkspaceDescriptor } from "@/stores/session-store";
import type { WorkspaceRecoveryModel } from "@/workspace-recovery/model";
import type { WorkspaceTabTarget } from "@/workspace-tabs/model";

export type WorkspaceRouteState =
  | { kind: "ready" }
  | {
      kind: "reconnecting";
      hostName: string;
      connectionStatus: Exclude<HostRuntimeConnectionStatus, "online">;
      lastError: string | null;
    }
  | {
      kind: "unreachable";
      hostName: string;
      connectionStatus: Extract<HostRuntimeConnectionStatus, "offline" | "error">;
      lastError: string | null;
    }
  | { kind: "loading"; hostName: string; waitingFor: WorkspaceLoadingSource }
  | { kind: "missing"; hostName: string }
  | { kind: "needsHostUpgrade"; hostName: string }
  | {
      kind: "archived";
      hostName: string;
      recovery: Extract<WorkspaceRecoveryModel, { kind: "recoverable" }>;
    }
  | { kind: "recoveryUnavailable"; hostName: string; message: string }
  | { kind: "recoveryInspectionFailed"; hostName: string; error: string };

/**
 * What a missing workspace is waiting on. The local cache answers without the host; "connection"
 * and "workspace" wait on the host, first for it to connect, then for it to send the workspace.
 */
export type WorkspaceLoadingSource = "cache" | "connection" | "workspace";

export function resolveWorkspaceRouteState(input: {
  hostName: string;
  connectionStatus: HostRuntimeConnectionStatus;
  lastError: string | null;
  workspace: WorkspaceDescriptor | null;
  hasHydratedWorkspaces: boolean;
  /** The host's cached directory has been read, so a workspace it holds is in the store. */
  hasRestoredCachedDirectory: boolean;
  recovery: WorkspaceRecoveryModel;
}): WorkspaceRouteState {
  if (input.workspace) {
    if (input.connectionStatus === "online") {
      if (input.recovery.kind === "recoverable" && input.recovery.phase === "restoring") {
        return { kind: "archived", hostName: input.hostName, recovery: input.recovery };
      }
      return { kind: "ready" };
    }

    return {
      kind: "reconnecting",
      hostName: input.hostName,
      connectionStatus: input.connectionStatus,
      lastError: input.lastError,
    };
  }

  if (!input.hasRestoredCachedDirectory) {
    return { kind: "loading", hostName: input.hostName, waitingFor: "cache" };
  }

  // A host that is still connecting has not failed yet, so the workspace is still loading.
  if (input.connectionStatus === "connecting" || input.connectionStatus === "idle") {
    return { kind: "loading", hostName: input.hostName, waitingFor: "connection" };
  }

  if (input.connectionStatus !== "online") {
    return {
      kind: "unreachable",
      hostName: input.hostName,
      connectionStatus: input.connectionStatus,
      lastError: input.lastError,
    };
  }

  if (!input.hasHydratedWorkspaces) {
    return { kind: "loading", hostName: input.hostName, waitingFor: "workspace" };
  }
  if (input.recovery.kind === "idle") {
    return { kind: "missing", hostName: input.hostName };
  }

  switch (input.recovery.kind) {
    case "checking":
      return { kind: "loading", hostName: input.hostName, waitingFor: "workspace" };
    case "needsHostUpgrade":
      return { kind: "needsHostUpgrade", hostName: input.hostName };
    case "recoverable":
      return { kind: "archived", hostName: input.hostName, recovery: input.recovery };
    case "unavailable":
      return {
        kind: "recoveryUnavailable",
        hostName: input.hostName,
        message: input.recovery.recovery.message,
      };
    case "unsupportedAction":
      return {
        kind: "recoveryUnavailable",
        hostName: input.hostName,
        message: "Update Paseo to recover this workspace.",
      };
    case "inspectionFailed":
      return {
        kind: "recoveryInspectionFailed",
        hostName: input.hostName,
        error: input.recovery.error,
      };
  }
}

/**
 * Inspects daemon recovery whenever a hydrated workspace is missing from the live list, except on a
 * cold-launch restore with no explicit agent target (which redirects home instead).
 */
export function shouldInspectWorkspaceRecovery(input: {
  hasHydratedWorkspaces: boolean;
  workspace: WorkspaceDescriptor | null;
  pendingOpenTarget: WorkspaceTabTarget | null;
  isPendingStartupRestore: boolean;
}): boolean {
  if (!input.hasHydratedWorkspaces || input.workspace !== null) {
    return false;
  }
  if (input.isPendingStartupRestore && input.pendingOpenTarget?.kind !== "agent") {
    return false;
  }
  return true;
}

/**
 * Picks the agent whose stored timeline replaces the layout while its workspace is archived:
 * an explicit open target first, then the workspace's focused or open agent tab, then the host's
 * latest archived agent for the workspace.
 */
export function resolveArchivedViewAgentId(input: {
  state: WorkspaceRouteState;
  pendingOpenTarget: WorkspaceTabTarget | null;
  focusedPaneAgentId: string | null;
  layoutAgentId: string | null;
  archivedWorkspaceAgentId: string | null;
}): string | null {
  if (input.state.kind !== "archived") {
    return null;
  }
  if (input.pendingOpenTarget?.kind === "agent") {
    return input.pendingOpenTarget.agentId;
  }
  return input.focusedPaneAgentId ?? input.layoutAgentId ?? input.archivedWorkspaceAgentId ?? null;
}

/**
 * Returns an explicitly targeted agent while a missing workspace is still running recovery
 * inspection, so its timeline sync starts in parallel with `workspace.recovery.inspect`.
 */
export function resolveLoadingRouteAgentId(input: {
  state: WorkspaceRouteState;
  pendingOpenTarget: WorkspaceTabTarget | null;
}): string | null {
  if (input.state.kind !== "loading" || input.state.waitingFor !== "workspace") {
    return null;
  }
  return input.pendingOpenTarget?.kind === "agent" ? input.pendingOpenTarget.agentId : null;
}

export type WorkspaceArchivePresentation = "none" | "settling" | "archived";

/**
 * Keeps a live workspace mounted in place while an out-of-band archive runs and recovery
 * inspection settles, then switches to an in-place archived presentation for a single-pane agent
 * view so the timeline stays mounted without flashing.
 */
export function resolveWorkspaceArchivePresentation(input: {
  hadLiveWorkspace: boolean;
  hasActiveWorkspace: boolean;
  isWorkspaceArchiving: boolean;
  routeState: WorkspaceRouteState;
  focusedPaneAgentId: string | null;
  workspaceHasMultiplePanes: boolean;
}): WorkspaceArchivePresentation {
  if (!input.hadLiveWorkspace) {
    return "none";
  }
  if (input.hasActiveWorkspace) {
    return input.isWorkspaceArchiving ? "settling" : "none";
  }
  if (input.routeState.kind === "loading") {
    return "settling";
  }
  if (
    input.routeState.kind === "archived" &&
    input.routeState.recovery.phase !== "restoring" &&
    input.focusedPaneAgentId !== null &&
    !input.workspaceHasMultiplePanes
  ) {
    return "archived";
  }
  return "none";
}
