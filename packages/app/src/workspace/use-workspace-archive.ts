import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useToast } from "@/contexts/toast-context";
import { queryClient } from "@/data/query-client";
import {
  buildWorktreeArchiveRiskReasons,
  confirmRiskyWorktreeArchive,
  DEFAULT_WORKTREE_ARCHIVE_WARNING_LABELS,
  readWorktreeArchiveRisk,
  type WorktreeArchiveWarningLabels,
} from "@/git/worktree-archive-warning";
import type { WorkspaceDescriptor } from "@/stores/session-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { confirmDialog } from "@/utils/confirm-dialog";
import { buildWorkspaceTabPersistenceKey } from "@/workspace-tabs/model";
import {
  refetchArchivedWorkspaces,
  removeWorkspaceFromArchivedCaches,
} from "@/workspace/archived-workspaces";
import { archiveWorkspaceWithUndo, supportsWorkspaceArchiveUndo } from "@/workspace/archive-undo";
import { DELETE_WORKSPACE_MESSAGE, deleteWorkspaceAgents } from "@/workspace/use-workspace-delete";
import {
  archiveWorkspaceOptimistically,
  type WorkspaceArchiveTarget,
} from "@/workspace/workspace-archive";

function purgeArchivedWorkspaceState(input: { serverId: string; workspaceId: string }): void {
  const workspaceKey = buildWorkspaceTabPersistenceKey(input);
  if (workspaceKey) {
    useWorkspaceLayoutStore.getState().purgeWorkspace(workspaceKey);
  }
}

export interface ArchiveWorkspaceInput {
  serverId: string;
  workspaceId: string;
  /** Needed to delete the workspace. Absent → `deleteWorkspace` does nothing. */
  projectId?: string | null;
  workspaceKind: WorkspaceDescriptor["workspaceKind"];
  workspaceDirectory: string;
  name: string;
  /** Labels the warning's line counts. Whether to warn comes from the host's git state. */
  diffStat?: { additions: number; deletions: number } | null;
  warningLabels?: WorktreeArchiveWarningLabels;
  /** Runs once the archive starts, with the workspace being archived. */
  onArchiveStarted: (workspace: WorkspaceArchiveTarget) => void;
  onSetHiding?: (hiding: boolean) => void;
  /** Runs after the archive is confirmed and before the workspace is hidden, e.g. an exit animation. */
  beforeHide?: () => Promise<void>;
}

export interface WorkspaceArchiveController {
  archive: () => void;
  /** Asks first, then archives the workspace and deletes its agents. */
  deleteWorkspace: () => void;
}

export function useWorkspaceArchive(input: ArchiveWorkspaceInput): WorkspaceArchiveController {
  const {
    serverId,
    workspaceId,
    projectId,
    workspaceKind,
    workspaceDirectory,
    name,
    diffStat,
    warningLabels = DEFAULT_WORKTREE_ARCHIVE_WARNING_LABELS,
    onArchiveStarted,
    onSetHiding,
    beforeHide,
  } = input;
  const { t } = useTranslation();
  const toast = useToast();
  const confirmingRef = useRef(false);
  // The archive starts after the host answers and you confirm. By then you may have opened another
  // workspace, so the redirect reads the selection from the latest render.
  const onArchiveStartedRef = useRef(onArchiveStarted);
  onArchiveStartedRef.current = onArchiveStarted;

  // A delete passes afterArchive. It archives without the undo toast, since what follows can't
  // be undone.
  const archiveWorkspaceRecord = useCallback(
    async (afterArchive?: (client: DaemonClient) => Promise<void>) => {
      const client = getHostRuntimeStore().getClient(serverId);
      if (!client) {
        toast.error(t("sidebar.workspace.toasts.hostDisconnected"));
        return;
      }
      const workspace = { serverId, workspaceId };
      onSetHiding?.(true);
      try {
        onArchiveStartedRef.current(workspace);
        await beforeHide?.();
        if (!afterArchive && supportsWorkspaceArchiveUndo(serverId)) {
          await archiveWorkspaceWithUndo({
            client,
            workspace,
            toast,
            onArchiveCommitted: () => purgeArchivedWorkspaceState(workspace),
          });
        } else {
          // COMPAT(workspaceArchiveUndo): hosts before v0.15.3 cannot undo; remove after 2027-05-06.
          await archiveWorkspaceOptimistically({ client, workspace });
          purgeArchivedWorkspaceState(workspace);
          await afterArchive?.(client);
        }
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : t("sidebar.workspace.toasts.archiveFailed"),
        );
      } finally {
        onSetHiding?.(false);
      }
    },
    [beforeHide, onSetHiding, serverId, t, toast, workspaceId],
  );

  // The host removes a worktree it archives, uncommitted work included. Ask it what that would
  // lose: the sidebar row's git status is empty until the row receives it.
  const confirmWorktreeArchive = useCallback(async (): Promise<boolean> => {
    const client = getHostRuntimeStore().getClient(serverId);
    if (!client) {
      toast.error(t("sidebar.workspace.toasts.hostDisconnected"));
      return false;
    }
    const risk = await readWorktreeArchiveRisk(client, workspaceDirectory).catch(
      (error: unknown) => {
        toast.error(
          error instanceof Error ? error.message : t("sidebar.workspace.toasts.archiveFailed"),
        );
        return null;
      },
    );
    if (!risk) {
      return false;
    }
    return await confirmRiskyWorktreeArchive(
      { workspaceName: name, diffStat, ...risk },
      warningLabels,
    );
  }, [diffStat, name, serverId, t, toast, warningLabels, workspaceDirectory]);

  const archive = useCallback(() => {
    // A second press while the host answers or the warning is open would ask twice.
    if (confirmingRef.current) {
      return;
    }
    void (async () => {
      if (workspaceKind === "worktree") {
        confirmingRef.current = true;
        let confirmed: boolean;
        try {
          confirmed = await confirmWorktreeArchive();
        } finally {
          confirmingRef.current = false;
        }
        if (!confirmed) {
          return;
        }
      }
      await archiveWorkspaceRecord();
    })();
  }, [archiveWorkspaceRecord, confirmWorktreeArchive, workspaceKind]);

  const deleteWorkspace = useCallback(() => {
    if (!projectId) return;
    void (async () => {
      let risks: string[] = [];
      if (workspaceKind === "worktree") {
        // The host's git state says what the worktree would lose, as it does for an archive.
        const client = getHostRuntimeStore().getClient(serverId);
        if (!client) {
          toast.error(t("sidebar.workspace.toasts.hostDisconnected"));
          return;
        }
        try {
          const risk = await readWorktreeArchiveRisk(client, workspaceDirectory);
          risks = buildWorktreeArchiveRiskReasons({ diffStat, ...risk }, warningLabels);
        } catch (error) {
          toast.error(
            error instanceof Error ? error.message : t("sidebar.workspace.toasts.archiveFailed"),
          );
          return;
        }
      }
      const confirmed = await confirmDialog({
        title: `Delete ${name}?`,
        message: [...risks, DELETE_WORKSPACE_MESSAGE].join("\n"),
        confirmLabel: "Delete",
        cancelLabel: "Cancel",
        destructive: true,
      });
      if (!confirmed) return;
      // Archiving stops the agents and cleans up the worktree. Deleting the archived agents then
      // takes the workspace out of the archived stack.
      await archiveWorkspaceRecord(async (client) => {
        try {
          await deleteWorkspaceAgents(client, { workspaceId, projectId });
          removeWorkspaceFromArchivedCaches(queryClient, { serverId, workspaceId });
        } finally {
          refetchArchivedWorkspaces(queryClient);
        }
      });
    })();
  }, [
    archiveWorkspaceRecord,
    diffStat,
    name,
    projectId,
    serverId,
    t,
    toast,
    warningLabels,
    workspaceDirectory,
    workspaceId,
    workspaceKind,
  ]);

  return {
    archive,
    deleteWorkspace,
  };
}
