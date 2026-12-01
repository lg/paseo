import { create } from "zustand";
import { queryClient } from "@/data/query-client";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { restoreWorkspaceAgent } from "./restore-agent";

const useRestoringWorkspacesStore = create<{ keys: ReadonlySet<string> }>(() => ({
  keys: new Set(),
}));

function restoringKey(serverId: string, workspaceId: string): string {
  return `${serverId}:${workspaceId}`;
}

function setRestoring(key: string, restoring: boolean): void {
  useRestoringWorkspacesStore.setState((state) => {
    const keys = new Set(state.keys);
    if (restoring) keys.add(key);
    else keys.delete(key);
    return { keys };
  });
}

export function useIsWorkspaceRestoring(serverId: string, workspaceId: string): boolean {
  const key = restoringKey(serverId, workspaceId);
  return useRestoringWorkspacesStore((state) => state.keys.has(key));
}

/**
 * Unarchives a workspace and the agent opened in it, from the sidebar or the agent's footer. The
 * restore is tracked here rather than by the button that started it, so the footer shows it
 * either way. The host lists the workspace again before it answers, so the open workspace screen
 * has already switched to the live workspace when the Archived drawer closes.
 */
export async function unarchiveWorkspaceAgent(
  client: Parameters<typeof restoreWorkspaceAgent>[0],
  input: { serverId: string; workspaceId: string; agentId: string },
): Promise<void> {
  const key = restoringKey(input.serverId, input.workspaceId);
  if (useRestoringWorkspacesStore.getState().keys.has(key)) return;
  setRestoring(key, true);
  try {
    await restoreWorkspaceAgent(client, input);
    void queryClient.invalidateQueries({
      queryKey: ["workspaceRecovery", input.serverId, input.workspaceId],
    });
  } finally {
    setRestoring(key, false);
  }
  useSidebarCollapsedSectionsStore.getState().requestArchivedClose();
}
