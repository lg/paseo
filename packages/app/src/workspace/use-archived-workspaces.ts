import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/shallow";
import { hasPendingWorkspaceArchives } from "@/contexts/session-workspace-upserts";
import { useFetchQuery } from "@/data/query";
import { useAgentHistory } from "@/hooks/use-agent-history";
import { useHostFeatureMap } from "@/runtime/host-features";
import {
  getHostRuntimeStore,
  useHostRuntimeConnectionStatuses,
  useHosts,
} from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import {
  type ArchivedWorkspace,
  archivedWorkspacesFromHistory,
  archivedWorkspacesQueryKey,
  fetchArchivedWorkspaces,
  sortByNewestArchive,
} from "@/workspace/archived-workspaces";
import { useArchivedWorkspaceCount } from "@/workspace/use-archived-workspace-count";

/** How many more archived workspaces each host returns every time the end comes into view. */
export const ARCHIVED_WORKSPACES_PAGE_SIZE = 100;

/** How long the Archived drawer takes to slide open or closed, with a frame to spare. */
const DRAWER_SLIDE_MS = 220;

/** The whole pages it takes to list `rowCount` archived workspaces. */
function archivedWorkspacesLimitFor(rowCount: number): number {
  return Math.ceil(rowCount / ARCHIVED_WORKSPACES_PAGE_SIZE) * ARCHIVED_WORKSPACES_PAGE_SIZE;
}

export interface ArchivedWorkspacesResult {
  workspaces: ArchivedWorkspace[];
  /** Whether older archived workspaces are still unloaded. */
  hasMore: boolean;
  /** Every archived workspace on the online hosts, loaded or not. Null if a host can't count. */
  total: number | null;
  /** Report whether the end of the stack is on screen. While it is, older ones load. */
  setEndVisible: (visible: boolean) => void;
}

/**
 * The archived workspaces on the online hosts, newest archive first. Each host lists its archived
 * workspace records directly, so a workspace shows here whatever state its agents are in. Call it
 * from the component that renders the row flipper, so the flipper sees the stack change in the
 * same render.
 */
export function useArchivedWorkspaces(): ArchivedWorkspacesResult {
  const hosts = useHosts();
  const serverIds = useMemo(() => hosts.map((host) => host.serverId), [hosts]);
  const connectionStatuses = useHostRuntimeConnectionStatuses(serverIds);
  const supportsList = useHostFeatureMap(serverIds, "archivedWorkspaceList");
  const onlineServerIds = useMemo(
    () => serverIds.filter((serverId) => connectionStatuses.get(serverId) === "online"),
    [connectionStatuses, serverIds],
  );
  const listServerIds = useMemo(
    () => onlineServerIds.filter((serverId) => supportsList.get(serverId) === true),
    [onlineServerIds, supportsList],
  );
  const [endVisible, setEndVisible] = useState(false);
  const listedWorkspaceKeys = useSessionStore(
    useShallow((state) =>
      Object.entries(state.sessions).flatMap(([serverId, session]) =>
        Array.from(session.workspaces.values(), (workspace) => `${serverId}:${workspace.id}`),
      ),
    ),
  );
  const listedKey = listedWorkspaceKeys.join("\n");

  const [limit, setLimit] = useState(ARCHIVED_WORKSPACES_PAGE_SIZE);
  // A day pressed in the heat map can be further back than the pages loaded so far. Its pages load
  // once the drawer has slid open, since rendering them mid-slide makes the slide drop frames.
  const revealRowCount = useSidebarCollapsedSectionsStore(
    (state) => state.archivedRevealDay?.rowCount ?? 0,
  );
  useEffect(() => {
    const timer = setTimeout(() => {
      setLimit((current) => Math.max(current, archivedWorkspacesLimitFor(revealRowCount)));
    }, DRAWER_SLIDE_MS);
    return () => clearTimeout(timer);
  }, [revealRowCount]);
  // A closed drawer goes back to its first page. On native the drawer's open transition stops
  // partway when it has a couple of hundred rows to lay out, see `SidebarDrawerGroup`. Subscribed
  // to here, not selected, so a toggle doesn't re-render the row flipper.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = useSidebarCollapsedSectionsStore.subscribe((state, previous) => {
      if (state.archivedExpanded === previous.archivedExpanded) return;
      clearTimeout(timer);
      if (state.archivedExpanded) return;
      timer = setTimeout(() => setLimit(ARCHIVED_WORKSPACES_PAGE_SIZE), DRAWER_SLIDE_MS);
    });
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, []);
  const list = useFetchQuery({
    queryKey: archivedWorkspacesQueryKey(listServerIds, limit),
    enabled: listServerIds.length > 0,
    dataShape: "list",
    staleTimeMs: 30_000,
    queryFn: () =>
      fetchArchivedWorkspaces({
        hosts: listServerIds.flatMap((serverId) => {
          const client = getHostRuntimeStore().getClient(serverId);
          return client ? [{ serverId, client }] : [];
        }),
        limit,
      }),
  });
  const { refetch } = list;
  // A workspace leaving or rejoining the live list is an archive or unarchive, so the hosts' lists
  // changed too. Joins a fetch already in flight instead of starting another. A local archive
  // refetches once the daemon answers, and refetching before then would drop its row until it did.
  useEffect(() => {
    if (listServerIds.length > 0 && !hasPendingWorkspaceArchives()) {
      void refetch({ cancelRefetch: false });
    }
  }, [listServerIds.length, listedKey, refetch]);
  const listHasMore = list.data?.hasMore === true;
  const listCanGrow = listHasMore && !list.isFetching && !list.isError;
  useEffect(() => {
    if (endVisible && listCanGrow) setLimit((current) => current + ARCHIVED_WORKSPACES_PAGE_SIZE);
  }, [endVisible, listCanGrow]);

  // COMPAT(archivedWorkspaceList): added in v0.15.1, remove after 2027-05-04. Hosts without the
  // list still get their archived workspaces from History's archived agents.
  const history = useAgentHistory({});
  const hasHistoryHosts = onlineServerIds.length > listServerIds.length;
  const historyHasMore = hasHistoryHosts && history.hasMore;
  const { isLoadingMore, isError, loadMore } = history;
  // Keeps going while the end stays on screen, since a page can hold no archived workspaces and
  // leave the end where it was. A failed page stops it rather than retrying in a loop.
  useEffect(() => {
    if (endVisible && historyHasMore && !isLoadingMore && !isError) loadMore();
  }, [endVisible, historyHasMore, isError, isLoadingMore, loadMore]);

  const workspaces = useMemo(() => {
    const listed = new Set(listedWorkspaceKeys);
    const fromList = new Set(listServerIds);
    const historyAgents = hasHistoryHosts
      ? history.agents.filter((agent) => !fromList.has(agent.serverId))
      : [];
    const listRows = (list.data?.workspaces ?? []).filter(
      (workspace) => fromList.has(workspace.serverId) && !listed.has(workspace.key),
    );
    return sortByNewestArchive([
      ...listRows,
      ...archivedWorkspacesFromHistory(historyAgents, listed),
    ]);
  }, [hasHistoryHosts, history.agents, list.data, listServerIds, listedWorkspaceKeys]);

  const total = useArchivedWorkspaceCount(`${workspaces.length}:${listedWorkspaceKeys.length}`);
  return { workspaces, hasMore: listHasMore || historyHasMore, total, setEndVisible };
}
