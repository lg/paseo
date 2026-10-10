import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/contexts/toast-context";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { toErrorMessage } from "@/utils/error-messages";

export interface WorkspaceUnarchiveController {
  unarchive: () => void;
  pending: boolean;
}

/**
 * Unarchives a workspace the way its workspace screen does, recreating the worktree if it was
 * removed. The daemon then lists the workspace again, which takes it out of the archived stack.
 */
export function useWorkspaceUnarchive(input: {
  serverId: string;
  workspaceId: string;
}): WorkspaceUnarchiveController {
  const { serverId, workspaceId } = input;
  const { t } = useTranslation();
  const toast = useToast();
  const [pending, setPending] = useState(false);

  const unarchive = useCallback(() => {
    const client = getHostRuntimeStore().getClient(serverId);
    if (!client) {
      toast.error(t("sidebar.workspace.toasts.hostDisconnected"));
      return;
    }
    setPending(true);
    void client
      .restoreWorkspace(workspaceId)
      .catch((error: unknown) => toast.error(toErrorMessage(error)))
      .finally(() => setPending(false));
  }, [serverId, t, toast, workspaceId]);

  return { unarchive, pending };
}
