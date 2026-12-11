import { useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { hasPendingWorkspaceArchives } from "@/contexts/session-workspace-upserts";
import { useFetchQueries, useFetchQuery } from "@/data/query";
import { useAgentHistory } from "@/hooks/use-agent-history";
import { useHostFeature, useHostFeatureMap } from "@/runtime/host-features";
import {
  getHostRuntimeStore,
  useHostRuntimeClient,
  useHostRuntimeConnectionStatuses,
  useHostRuntimeIsConnected,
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
import { useRetainedPanelActive } from "@/components/retained-panel";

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
  /** True while hosts are still connecting or answering and no archived rows have arrived yet. */
  loading: boolean;
  /** Report whether the end of the stack is on screen. While it is, older ones load. */
  setEndVisible: (visible: boolean) => void;
}

/**
 * The archived workspaces on the configured hosts, newest archive first. Each host queries its own
 * archived workspace records independently so one slow or connecting host never blocks the others
 * and reconnects keep the last loaded rows on screen. Call it from the component that renders the
 * row flipper, so the flipper sees the stack change in the same render.
 */
export function useArchivedWorkspaces(): ArchivedWorkspacesResult {
  const isPanelActive = useRetainedPanelActive();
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
  const listQueries = useFetchQueries(
    useMemo(
      () =>
        serverIds.map((serverId) => ({
          queryKey: archivedWorkspacesQueryKey([serverId], limit),
          enabled:
            isPanelActive &&
            connectionStatuses.get(serverId) === "online" &&
            supportsList.get(serverId) === true,
          dataShape: "list" as const,
          staleTimeMs: 30_000,
          queryFn: () => {
            const client = getHostRuntimeStore().getClient(serverId);
            if (!client) throw new Error(`Host ${serverId} is not connected`);
            return fetchArchivedWorkspaces({ hosts: [{ serverId, client }], limit });
          },
        })),
      [connectionStatuses, isPanelActive, limit, serverIds, supportsList],
    ),
  );
  const listQueriesRef = useRef(listQueries);
  listQueriesRef.current = listQueries;
  const previousListedKeyRef = useRef(listedKey);
  // A workspace leaving or rejoining the live list is an archive or unarchive, so the hosts' lists
  // changed too. Joins a fetch already in flight instead of starting another. A local archive
  // refetches once the daemon answers, and refetching before then would drop its row until it did.
  useEffect(() => {
    if (previousListedKeyRef.current === listedKey) return;
    previousListedKeyRef.current = listedKey;
    if (listServerIds.length === 0 || hasPendingWorkspaceArchives()) return;
    for (const query of listQueriesRef.current) {
      if (query.isEnabled) void query.refetch({ cancelRefetch: false });
    }
  }, [listServerIds.length, listedKey]);
  const listHasMore = listQueries.some((query) => query.data?.hasMore === true);
  const listAnyFetching = listQueries.some((query) => query.isFetching);
  const listAllErrored =
    listServerIds.length > 0 && listQueries.every((query) => !query.isEnabled || query.isError);
  const listCanGrow = listHasMore && !listAnyFetching && !listAllErrored;
  useEffect(() => {
    if (endVisible && listCanGrow) setLimit((current) => current + ARCHIVED_WORKSPACES_PAGE_SIZE);
  }, [endVisible, listCanGrow]);

  // COMPAT(archivedWorkspaceList): added in v0.15.1, remove after 2027-05-04. Hosts without the
  // list still get their archived workspaces from History's archived agents.
  const hasHistoryHosts = onlineServerIds.length > listServerIds.length;
  const history = useAgentHistory({ enabled: hasHistoryHosts });
  const historyHasMore = hasHistoryHosts && history.hasMore;
  const { isLoadingMore, isError, loadMore } = history;
  // Keeps going while the end stays on screen, since a page can hold no archived workspaces and
  // leave the end where it was. A failed page stops it rather than retrying in a loop.
  useEffect(() => {
    if (endVisible && historyHasMore && !isLoadingMore && !isError) loadMore();
  }, [endVisible, historyHasMore, isError, isLoadingMore, loadMore]);

  const workspaces = useMemo(() => {
    const listed = new Set(listedWorkspaceKeys);
    const historyHostIds = new Set(
      onlineServerIds.filter((serverId) => supportsList.get(serverId) !== true),
    );
    const historyAgents = hasHistoryHosts
      ? history.agents.filter((agent) => historyHostIds.has(agent.serverId))
      : [];
    const listRows = listQueries.flatMap((query, index) => {
      const serverId = serverIds[index];
      if (!serverId || historyHostIds.has(serverId)) return [];
      return (query.data?.workspaces ?? []).filter((workspace) => !listed.has(workspace.key));
    });
    return sortByNewestArchive([
      ...listRows,
      ...archivedWorkspacesFromHistory(historyAgents, listed),
    ]);
  }, [
    hasHistoryHosts,
    history.agents,
    listQueries,
    listedWorkspaceKeys,
    onlineServerIds,
    serverIds,
    supportsList,
  ]);

  const hasSettlingHost = serverIds.some((serverId) => {
    const status = connectionStatuses.get(serverId);
    return status === "connecting" || status === "idle";
  });
  const hasPendingListHost = listQueries.some(
    (query, index) =>
      connectionStatuses.get(serverIds[index]!) === "online" &&
      supportsList.get(serverIds[index]!) === true &&
      query.data === undefined,
  );
  const hasPendingHistory = hasHistoryHosts && (history.isLoading || history.isError);
  const loading =
    workspaces.length === 0 &&
    serverIds.length > 0 &&
    (onlineServerIds.length === 0 || hasSettlingHost || hasPendingListHost || hasPendingHistory);

  const total = useArchivedWorkspaceCount(`${workspaces.length}:${listedWorkspaceKeys.length}`);
  return { workspaces, hasMore: listHasMore || historyHasMore, total, loading, setEndVisible };
}

/**
 * Looks up the latest agent id for an archived workspace when the route has no explicit or layout
 * agent target. Shares the first-page archived list query cache with `useArchivedWorkspaces`.
 */
export function useArchivedWorkspaceAgentId(input: {
  serverId: string;
  workspaceId: string;
  enabled: boolean;
}): string | null {
  const client = useHostRuntimeClient(input.serverId);
  const isConnected = useHostRuntimeIsConnected(input.serverId);
  const supportsList = useHostFeature(input.serverId, "archivedWorkspaceList");
  const query = useFetchQuery({
    queryKey: archivedWorkspacesQueryKey([input.serverId], ARCHIVED_WORKSPACES_PAGE_SIZE),
    dataShape: "list",
    staleTimeMs: 30_000,
    enabled: Boolean(input.enabled && client && isConnected && supportsList),
    queryFn: () => {
      if (!client) throw new Error(`Host ${input.serverId} is not connected`);
      return fetchArchivedWorkspaces({
        hosts: [{ serverId: input.serverId, client }],
        limit: ARCHIVED_WORKSPACES_PAGE_SIZE,
      });
    },
  });
  if (!input.enabled) return null;
  const match = query.data?.workspaces.find(
    (workspace) =>
      workspace.serverId === input.serverId && workspace.workspaceId === input.workspaceId,
  );
  return match?.agentId ?? null;
}
