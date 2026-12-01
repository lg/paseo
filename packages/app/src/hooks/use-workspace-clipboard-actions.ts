import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import * as Clipboard from "expo-clipboard";
import { useToast } from "@/contexts/toast-context";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { normalizeHostLabel } from "@/types/host-connection";
import { requireWorkspaceDirectory } from "@/utils/workspace-directory";

// Everything the copy actions actually need. Kept narrower than SidebarWorkspaceEntry so the
// command center can build one from the active route selection without a sidebar row.
export interface CopyableWorkspace {
  serverId: string;
  workspaceId: string;
  name?: string | null;
  workspaceDirectory?: string | null;
  currentBranch?: string | null;
}

export interface WorkspaceClipboardActions {
  copyWorkspaceId: (workspace: Pick<CopyableWorkspace, "serverId" | "workspaceId">) => void;
  copyWorkspaceName: (workspace: Pick<CopyableWorkspace, "name">) => void;
  copyPath: (workspace: Pick<CopyableWorkspace, "workspaceId" | "workspaceDirectory">) => void;
  copyBranchName: (workspace: Pick<CopyableWorkspace, "currentBranch">) => void;
}

export function formatWorkspaceIdForClipboard(input: {
  serverId: string;
  workspaceId: string;
  hostLabel?: string | null;
}): string {
  return `${normalizeHostLabel(input.hostLabel, input.serverId)}:${input.workspaceId}`;
}

export function useWorkspaceClipboardActions(): WorkspaceClipboardActions {
  const { t } = useTranslation();
  const toast = useToast();

  const copyWorkspaceId = useCallback(
    (workspace: Pick<CopyableWorkspace, "serverId" | "workspaceId">) => {
      const workspaceId = workspace.workspaceId.trim();
      if (!workspaceId) {
        return;
      }
      const hostLabel = getHostRuntimeStore()
        .getHosts()
        .find((host) => host.serverId === workspace.serverId)?.label;
      void Clipboard.setStringAsync(
        formatWorkspaceIdForClipboard({
          serverId: workspace.serverId,
          workspaceId,
          hostLabel,
        }),
      );
      toast.copied(t("sidebar.workspace.toasts.workspaceIdCopiedLabel"));
    },
    [t, toast],
  );

  const copyWorkspaceName = useCallback(
    (workspace: Pick<CopyableWorkspace, "name">) => {
      const name = workspace.name?.trim();
      if (!name) {
        return;
      }
      void Clipboard.setStringAsync(name);
      toast.copied(t("sidebar.workspace.toasts.workspaceNameCopiedLabel"));
    },
    [t, toast],
  );

  const copyPath = useCallback(
    (workspace: Pick<CopyableWorkspace, "workspaceId" | "workspaceDirectory">) => {
      let copyTargetDirectory: string;
      try {
        copyTargetDirectory = requireWorkspaceDirectory({
          workspaceId: workspace.workspaceId,
          workspaceDirectory: workspace.workspaceDirectory,
        });
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : t("sidebar.workspace.toasts.workspacePathUnavailable"),
        );
        return;
      }
      void Clipboard.setStringAsync(copyTargetDirectory);
      toast.copied(t("sidebar.workspace.toasts.pathCopied"));
    },
    [t, toast],
  );

  const copyBranchName = useCallback(
    (workspace: Pick<CopyableWorkspace, "currentBranch">) => {
      if (!workspace.currentBranch) {
        return;
      }
      void Clipboard.setStringAsync(workspace.currentBranch);
      toast.copied(t("sidebar.workspace.toasts.branchNameCopied"));
    },
    [t, toast],
  );

  return useMemo(
    () => ({ copyWorkspaceId, copyWorkspaceName, copyPath, copyBranchName }),
    [copyBranchName, copyPath, copyWorkspaceId, copyWorkspaceName],
  );
}
