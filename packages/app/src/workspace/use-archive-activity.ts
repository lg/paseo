import { useMemo, useState } from "react";
import { useFetchQuery } from "@/data/query";
import { useHostFeatureMap } from "@/runtime/host-features";
import {
  getHostRuntimeStore,
  useHostRuntimeConnectionStatuses,
  useHosts,
} from "@/runtime/host-runtime";
import { type ArchiveActivity, buildArchiveActivity } from "@/workspace/archive-activity";
import {
  archivedWorkspacesQueryKey,
  fetchArchivedWorkspaces,
} from "@/workspace/archived-workspaces";

/** Rows asked of each host per day of the range, enough for busy months. The Archived drawer pages 100 at a time. */
const ARCHIVE_ACTIVITY_ROWS_PER_DAY = 25;

/**
 * Up to the last `days` of archived workspaces on the online hosts, per day. Null until the range is
 * known and the hosts answer, and while no online host can list its archived workspaces.
 */
export function useArchiveActivity(days: number | null): ArchiveActivity | null {
  const hosts = useHosts();
  const serverIds = useMemo(() => hosts.map((host) => host.serverId), [hosts]);
  const connectionStatuses = useHostRuntimeConnectionStatuses(serverIds);
  const supportsList = useHostFeatureMap(serverIds, "archivedWorkspaceList");
  const listServerIds = useMemo(
    () =>
      serverIds.filter(
        (serverId) =>
          connectionStatuses.get(serverId) === "online" && supportsList.get(serverId) === true,
      ),
    [connectionStatuses, serverIds, supportsList],
  );
  const [today] = useState(() => new Date());
  const limit = (days ?? 0) * ARCHIVE_ACTIVITY_ROWS_PER_DAY;

  // Shares the Archived drawer's query root, so archiving updates both. A longer range keeps the
  // shorter one's rows on screen until its own arrive.
  const { data } = useFetchQuery({
    queryKey: archivedWorkspacesQueryKey(listServerIds, limit),
    enabled: days !== null && listServerIds.length > 0,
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

  return useMemo(
    () =>
      data && days !== null && listServerIds.length > 0
        ? buildArchiveActivity(
            data.workspaces.map((workspace) => workspace.archivedAt),
            today,
            days,
          )
        : null,
    [data, days, listServerIds.length, today],
  );
}
