import type { WorkspaceDescriptor } from "@/stores/session-store";
import { useWorkspaceFields } from "@/stores/session-store-hooks";

type DiffStat = NonNullable<WorkspaceDescriptor["diffStat"]>;

const ZERO_DIFF_STAT: DiffStat = { additions: 0, deletions: 0 };

export function useVisibleWorkspaceDiffStat(
  serverId: string,
  workspaceId: string,
): DiffStat | null {
  return useWorkspaceFields(serverId, workspaceId, resolveVisibleWorkspaceDiffStat);
}

export function useWorkspaceHasDiffStat(serverId: string, workspaceId: string): boolean {
  return (
    useWorkspaceFields(
      serverId,
      workspaceId,
      (workspace) => resolveVisibleWorkspaceDiffStat(workspace) !== null,
    ) ?? false
  );
}

function resolveVisibleWorkspaceDiffStat(
  workspace: Pick<WorkspaceDescriptor, "diffStat" | "gitRuntime">,
): DiffStat | null {
  if (workspace.diffStat) {
    return workspace.diffStat;
  }
  // Older daemons return null diffStat for binary-only, empty, or mode-only dirty trees.
  if (workspace.gitRuntime?.isDirty) {
    return ZERO_DIFF_STAT;
  }
  return null;
}
