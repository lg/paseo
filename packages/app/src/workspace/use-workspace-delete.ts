import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/contexts/toast-context";
import { queryClient } from "@/data/query-client";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { confirmDialog } from "@/utils/confirm-dialog";
import { toErrorMessage } from "@/utils/error-messages";
import { normalizeWorkspaceOpaqueId } from "@/utils/workspace-identity";
import {
  refetchArchivedWorkspaces,
  removeWorkspaceFromArchivedCaches,
} from "@/workspace/archived-workspaces";

const HISTORY_PAGE_LIMIT = 200;

type WorkspaceDeleteClient = Pick<DaemonClient, "fetchAgentHistory" | "deleteAgent">;

export interface WorkspaceDeleteTarget {
  serverId: string;
  workspaceId: string;
  projectId: string;
  name: string;
}

export interface WorkspaceDeleteController {
  deleteWorkspace: () => void;
  pending: boolean;
}

export const DELETE_WORKSPACE_MESSAGE =
  "This deletes the workspace and its agents' history. It can't be undone.";

/**
 * Deletes every agent the host has for the workspace and returns how many it deleted. The daemon
 * has no request to delete a workspace, and an archived workspace only shows in the sidebar through
 * its agents in History, so this is what takes it away for good. The worktree on disk is left alone.
 */
export async function deleteWorkspaceAgents(
  client: WorkspaceDeleteClient,
  input: { workspaceId: string; projectId: string },
): Promise<number> {
  const agentIds: string[] = [];
  let cursor: string | null = null;
  do {
    const payload = await client.fetchAgentHistory({
      filter: { projectKeys: [input.projectId] },
      page: cursor ? { limit: HISTORY_PAGE_LIMIT, cursor } : { limit: HISTORY_PAGE_LIMIT },
    });
    for (const entry of payload.entries) {
      if (normalizeWorkspaceOpaqueId(entry.agent.workspaceId) === input.workspaceId) {
        agentIds.push(entry.agent.id);
      }
    }
    cursor = payload.pageInfo.hasMore ? payload.pageInfo.nextCursor : null;
  } while (cursor);
  await Promise.all(agentIds.map((agentId) => client.deleteAgent(agentId)));
  return agentIds.length;
}

/** Asks first, then deletes an archived workspace from the sidebar's archived stack. */
export function useWorkspaceDelete(target: WorkspaceDeleteTarget): WorkspaceDeleteController {
  const { serverId, workspaceId, projectId, name } = target;
  const { t } = useTranslation();
  const toast = useToast();
  const [pending, setPending] = useState(false);

  const deleteWorkspace = useCallback(() => {
    void (async () => {
      const confirmed = await confirmDialog({
        title: `Delete ${name}?`,
        message: DELETE_WORKSPACE_MESSAGE,
        confirmLabel: "Delete",
        cancelLabel: "Cancel",
        destructive: true,
      });
      if (!confirmed) return;
      const client = getHostRuntimeStore().getClient(serverId);
      if (!client) {
        toast.error(t("sidebar.workspace.toasts.hostDisconnected"));
        return;
      }
      setPending(true);
      try {
        const deleted = await deleteWorkspaceAgents(client, { workspaceId, projectId });
        if (deleted === 0) throw new Error("The host has no agents for this workspace");
        removeWorkspaceFromArchivedCaches(queryClient, { serverId, workspaceId });
      } catch (error) {
        toast.error(toErrorMessage(error));
      } finally {
        setPending(false);
        refetchArchivedWorkspaces(queryClient);
      }
    })();
  }, [name, projectId, serverId, t, toast, workspaceId]);

  return { deleteWorkspace, pending };
}
