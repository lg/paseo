import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { useToast } from "@/contexts/toast-context";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import type { WorkspaceSnoozeChoice } from "@/workspace/snooze";

export interface WorkspaceSnoozeTarget {
  serverId: string;
  workspaceId: string;
}

/**
 * Snoozes a workspace until a time or until a watched PR/MR updates, or wakes it now with null.
 * The daemon's workspace update moves the row, so nothing here touches the sidebar. `onError` runs
 * after the failure toast.
 */
export function useWorkspaceSnooze(): (
  target: WorkspaceSnoozeTarget,
  choice: WorkspaceSnoozeChoice | null,
  onError?: () => void,
) => void {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate } = useMutation({
    mutationFn: async ({
      target,
      choice,
    }: {
      target: WorkspaceSnoozeTarget;
      choice: WorkspaceSnoozeChoice | null;
    }) => {
      const client = getHostRuntimeStore().getClient(target.serverId);
      if (!client) throw new Error(t("sidebar.workspace.toasts.hostDisconnected"));
      if (choice === null) {
        await client.setWorkspaceSnooze(target.workspaceId, null);
        return;
      }
      if (choice instanceof Date) {
        await client.setWorkspaceSnooze(target.workspaceId, choice.toISOString());
        return;
      }
      if ("untilWake" in choice) {
        await client.setWorkspaceSnooze(target.workspaceId, null, { untilWake: true });
        return;
      }
      await client.setWorkspaceSnooze(target.workspaceId, null, {
        changeRequestUrl: choice.changeRequestUrl,
      });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : t("workspaceSnooze.failed"));
    },
  });
  return useCallback(
    (target: WorkspaceSnoozeTarget, choice: WorkspaceSnoozeChoice | null, onError?: () => void) =>
      mutate({ target, choice }, { onError }),
    [mutate],
  );
}
