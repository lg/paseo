import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/contexts/toast-context";
import { useHostFeature } from "@/runtime/host-features";
import { getHostRuntimeStore } from "@/runtime/host-runtime";

/** Asks the host to name the workspace again. Null when the host can't. */
export function useRegenerateWorkspaceName(
  serverId: string,
  workspaceId: string,
): (() => void) | null {
  const { t } = useTranslation();
  const toast = useToast();
  const supported = useHostFeature(serverId, "workspaceTitleGeneration");
  const regenerate = useCallback(() => {
    const client = getHostRuntimeStore().getClient(serverId);
    if (!client) {
      toast.error(t("sidebar.workspace.toasts.hostDisconnected"));
      return;
    }
    toast.show(t("sidebar.workspace.actions.regeneratingName"));
    void client.generateWorkspaceTitle(workspaceId).catch((error) => {
      toast.error(error instanceof Error ? error.message : "Failed to generate workspace name");
    });
  }, [serverId, workspaceId, toast, t]);
  return supported ? regenerate : null;
}
