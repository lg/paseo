import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/contexts/toast-context";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { toErrorMessage } from "@/utils/error-messages";
import { navigateToAgent } from "@/utils/navigate-to-agent";
import {
  unarchiveWorkspaceAgent,
  useIsWorkspaceRestoring,
} from "@/workspace-recovery/restoring-workspaces";

export interface WorkspaceUnarchiveController {
  unarchive: () => void;
  pending: boolean;
}

/**
 * Unarchives a workspace the way its workspace screen does, recreating the worktree if it was
 * removed. It opens the workspace first, like pressing its archived row, so it stays selected
 * while the daemon lists it again and its row moves out of the archived stack.
 */
export function useWorkspaceUnarchive(input: {
  serverId: string;
  workspaceId: string;
  agentId: string;
}): WorkspaceUnarchiveController {
  const { serverId, workspaceId, agentId } = input;
  const { t } = useTranslation();
  const toast = useToast();
  const pending = useIsWorkspaceRestoring(serverId, workspaceId);

  const unarchive = useCallback(() => {
    const client = getHostRuntimeStore().getClient(serverId);
    if (!client) {
      toast.error(t("sidebar.workspace.toasts.hostDisconnected"));
      return;
    }
    navigateToAgent({ serverId, agentId, workspaceId, pin: true });
    unarchiveWorkspaceAgent(client, { serverId, workspaceId, agentId }).catch((error: unknown) =>
      toast.error(toErrorMessage(error)),
    );
  }, [agentId, serverId, t, toast, workspaceId]);

  return { unarchive, pending };
}
