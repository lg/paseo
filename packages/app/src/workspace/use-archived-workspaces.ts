import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useAgentHistory } from "@/hooks/use-agent-history";
import { useSessionStore } from "@/stores/session-store";
import {
  type ArchivedWorkspace,
  archivedWorkspacesFromHistory,
} from "@/workspace/archived-workspaces";
import { useArchivedWorkspaceCount } from "@/workspace/use-archived-workspace-count";

export interface ArchivedWorkspacesResult {
  workspaces: ArchivedWorkspace[];
  /** Whether older History pages, which may hold more archived workspaces, are still unloaded. */
  hasMore: boolean;
  /** Every archived workspace on the online hosts, loaded or not. Null if a host can't count. */
  total: number | null;
  /** Report whether the end of the stack is on screen. While it is, older History pages load. */
  setEndVisible: (visible: boolean) => void;
}

/**
 * The archived workspaces in the History pages loaded so far. Call it from the component that
 * renders the row flipper, so the flipper sees the stack change in the same render.
 */
export function useArchivedWorkspaces(): ArchivedWorkspacesResult {
  const { agents, hasMore, isLoadingMore, isError, loadMore } = useAgentHistory({});
  const [endVisible, setEndVisible] = useState(false);
  const listedWorkspaceKeys = useSessionStore(
    useShallow((state) =>
      Object.entries(state.sessions).flatMap(([serverId, session]) =>
        Array.from(session.workspaces.values(), (workspace) => `${serverId}:${workspace.id}`),
      ),
    ),
  );

  // Keeps going while the end stays on screen, since a page can hold no archived workspaces and
  // leave the end where it was. A failed page stops it rather than retrying in a loop.
  useEffect(() => {
    if (endVisible && hasMore && !isLoadingMore && !isError) loadMore();
  }, [endVisible, hasMore, isError, isLoadingMore, loadMore]);

  const workspaces = useMemo(
    () => archivedWorkspacesFromHistory(agents, new Set(listedWorkspaceKeys)),
    [agents, listedWorkspaceKeys],
  );
  const total = useArchivedWorkspaceCount(`${workspaces.length}:${listedWorkspaceKeys.length}`);
  return { workspaces, hasMore, total, setEndVisible };
}
