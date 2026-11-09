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

/** Enough rows per host for three busy months. The Archived drawer pages 100 at a time. */
const ARCHIVE_ACTIVITY_LIMIT = 2000;

/**
 * The last three months of archived workspaces on the online hosts, per day. Null until the hosts answer,
 * and while no online host can list its archived workspaces.
 */
export function useArchiveActivity(): ArchiveActivity | null {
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

  // Shares the Archived drawer's query root, so archiving updates both.
  const { data } = useFetchQuery({
    queryKey: archivedWorkspacesQueryKey(listServerIds, ARCHIVE_ACTIVITY_LIMIT),
    enabled: listServerIds.length > 0,
    dataShape: "list",
    staleTimeMs: 30_000,
    queryFn: () =>
      fetchArchivedWorkspaces({
        hosts: listServerIds.flatMap((serverId) => {
          const client = getHostRuntimeStore().getClient(serverId);
          return client ? [{ serverId, client }] : [];
        }),
        limit: ARCHIVE_ACTIVITY_LIMIT,
      }),
  });

  return useMemo(
    () =>
      data && listServerIds.length > 0
        ? buildArchiveActivity(
            data.workspaces.map((workspace) => workspace.archivedAt),
            today,
          )
        : null,
    [data, listServerIds.length, today],
  );
}
