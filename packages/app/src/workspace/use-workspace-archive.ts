import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useToast } from "@/contexts/toast-context";
import { queryClient } from "@/data/query-client";
import {
  buildWorktreeArchiveRiskReasons,
  confirmRiskyWorktreeArchive,
  DEFAULT_WORKTREE_ARCHIVE_WARNING_LABELS,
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
import { DELETE_WORKSPACE_MESSAGE, deleteWorkspaceAgents } from "@/workspace/use-workspace-delete";
import { archiveWorkspaceOptimistically } from "@/workspace/workspace-archive";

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
  name: string;
  isDirty?: boolean | null;
  aheadOfOrigin?: number | null;
  diffStat?: { additions: number; deletions: number } | null;
  warningLabels?: WorktreeArchiveWarningLabels;
  onArchiveStarted: () => void;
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
    name,
    isDirty,
    aheadOfOrigin,
    diffStat,
    warningLabels = DEFAULT_WORKTREE_ARCHIVE_WARNING_LABELS,
    onArchiveStarted,
    onSetHiding,
    beforeHide,
  } = input;
  const { t } = useTranslation();
  const toast = useToast();

  const archiveWorkspaceRecord = useCallback(
    async (afterArchive?: (client: DaemonClient) => Promise<void>) => {
      const client = getHostRuntimeStore().getClient(serverId);
      if (!client) {
        toast.error(t("sidebar.workspace.toasts.hostDisconnected"));
        return;
      }
      onSetHiding?.(true);
      try {
        onArchiveStarted();
        await beforeHide?.();
        await archiveWorkspaceOptimistically({
          client,
          workspace: {
            serverId,
            workspaceId,
          },
        });
        purgeArchivedWorkspaceState({ serverId, workspaceId });
        await afterArchive?.(client);
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : t("sidebar.workspace.toasts.archiveFailed"),
        );
      } finally {
        onSetHiding?.(false);
      }
    },
    [beforeHide, onArchiveStarted, onSetHiding, serverId, t, toast, workspaceId],
  );

  const archive = useCallback(() => {
    void (async () => {
      if (workspaceKind === "worktree") {
        const confirmed = await confirmRiskyWorktreeArchive(
          {
            workspaceName: name,
            isDirty,
            aheadOfOrigin,
            diffStat,
          },
          warningLabels,
        );
        if (!confirmed) {
          return;
        }
      }
      await archiveWorkspaceRecord();
    })();
  }, [
    aheadOfOrigin,
    archiveWorkspaceRecord,
    diffStat,
    isDirty,
    name,
    warningLabels,
    workspaceKind,
  ]);

  const deleteWorkspace = useCallback(() => {
    if (!projectId) return;
    void (async () => {
      const risks =
        workspaceKind === "worktree"
          ? buildWorktreeArchiveRiskReasons({ isDirty, aheadOfOrigin, diffStat }, warningLabels)
          : [];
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
    aheadOfOrigin,
    archiveWorkspaceRecord,
    diffStat,
    isDirty,
    name,
    projectId,
    serverId,
    warningLabels,
    workspaceId,
    workspaceKind,
  ]);

  return {
    archive,
    deleteWorkspace,
  };
}
