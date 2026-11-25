import { useEffect, useMemo } from "react";
import { useFetchQuery } from "@/data/query";
import { useHostFeatureMap } from "@/runtime/host-features";
import {
  getHostRuntimeStore,
  useHostRuntimeConnectionStatuses,
  useHosts,
} from "@/runtime/host-runtime";

export const ARCHIVED_WORKSPACE_COUNT_QUERY_ROOT = ["archived-workspace-count"] as const;

/**
 * The number of archived workspaces on the online hosts, summed from each host's own count, so it
 * covers History pages that have not loaded yet. Offline hosts are left out, as they are from the
 * archived list. Null while any online host predates the count.
 *
 * `refreshKey` changes when the archived list or the open workspaces change, which refetches it.
 * The key stays out of the query key so the last count stays on screen while that runs.
 */
export function useArchivedWorkspaceCount(refreshKey: string): number | null {
  const hosts = useHosts();
  const serverIds = useMemo(() => hosts.map((host) => host.serverId), [hosts]);
  const connectionStatuses = useHostRuntimeConnectionStatuses(serverIds);
  const supportsCount = useHostFeatureMap(serverIds, "archivedWorkspaceCount");
  const onlineServerIds = useMemo(
    () => serverIds.filter((serverId) => connectionStatuses.get(serverId) === "online"),
    [connectionStatuses, serverIds],
  );
  const enabled =
    onlineServerIds.length > 0 &&
    onlineServerIds.every((serverId) => supportsCount.get(serverId) === true);

  const { data, refetch } = useFetchQuery({
    queryKey: [...ARCHIVED_WORKSPACE_COUNT_QUERY_ROOT, onlineServerIds],
    enabled,
    dataShape: "value",
    staleTimeMs: 30_000,
    queryFn: async () => {
      const runtime = getHostRuntimeStore();
      const counts = await Promise.all(
        onlineServerIds.map((serverId) => {
          const client = runtime.getClient(serverId);
          if (!client) throw new Error(`Host ${serverId} is not connected`);
          return client.countArchivedWorkspaces();
        }),
      );
      return counts.reduce((sum, count) => sum + count, 0);
    },
  });
  useEffect(() => {
    // Joins a fetch already in flight, such as the first one, instead of starting another.
    if (enabled) void refetch({ cancelRefetch: false });
  }, [enabled, refetch, refreshKey]);
  return enabled ? (data ?? null) : null;
}
