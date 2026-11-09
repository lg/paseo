import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { useToast } from "@/contexts/toast-context";
import { getHostRuntimeStore } from "@/runtime/host-runtime";

export interface WorkspaceSnoozeTarget {
  serverId: string;
  workspaceId: string;
}

/**
 * Snoozes a workspace until a time, or wakes it now with null. The daemon's workspace update moves
 * the row, so nothing here touches the sidebar. `onError` runs after the failure toast.
 */
export function useWorkspaceSnooze(): (
  target: WorkspaceSnoozeTarget,
  until: Date | null,
  onError?: () => void,
) => void {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate } = useMutation({
    mutationFn: async ({
      target,
      until,
    }: {
      target: WorkspaceSnoozeTarget;
      until: Date | null;
    }) => {
      const client = getHostRuntimeStore().getClient(target.serverId);
      if (!client) throw new Error(t("sidebar.workspace.toasts.hostDisconnected"));
      await client.setWorkspaceSnooze(target.workspaceId, until?.toISOString() ?? null);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : t("workspaceSnooze.failed"));
    },
  });
  return useCallback(
    (target: WorkspaceSnoozeTarget, until: Date | null, onError?: () => void) =>
      mutate({ target, until }, { onError }),
    [mutate],
  );
}
