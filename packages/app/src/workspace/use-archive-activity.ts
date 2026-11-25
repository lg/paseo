import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useFetchQueries } from "@/data/query";
import { useHostFeatureMap } from "@/runtime/host-features";
import {
  getHostRuntimeStore,
  useHostRuntimeConnectionStatuses,
  useHosts,
} from "@/runtime/host-runtime";
import {
  ARCHIVE_ACTIVITY_RANGES,
  type ArchiveActivity,
  archiveActivityWindowStart,
  buildArchiveActivity,
} from "@/workspace/archive-activity";
import {
  type ArchivedWorkspaceList,
  archivedWorkspacesQueryKey,
  fetchArchivedWorkspaces,
} from "@/workspace/archived-workspaces";
import { ARCHIVED_WORKSPACES_PAGE_SIZE } from "@/workspace/use-archived-workspaces";

/** Rows asked of each host per day of the range, enough for busy months. */
const ARCHIVE_ACTIVITY_ROWS_PER_DAY = 25;

/**
 * Progressive row limits per host. Starts at the Archived drawer's page size so both share the
 * first cache entry, then steps through shared milestones up to each range's cap.
 */
export const ARCHIVE_ACTIVITY_LIMIT_STAGES = [
  ARCHIVED_WORKSPACES_PAGE_SIZE,
  400,
  1200,
  ...ARCHIVE_ACTIVITY_RANGES.map((days) => days * ARCHIVE_ACTIVITY_ROWS_PER_DAY),
] as const;

export function nextArchiveActivityLimit(currentLimit: number, targetLimit: number): number | null {
  if (currentLimit >= targetLimit) return null;
  for (const stage of ARCHIVE_ACTIVITY_LIMIT_STAGES) {
    if (stage > currentLimit) return Math.min(stage, targetLimit);
  }
  return targetLimit;
}

function highestCachedWorkspaces(
  queryClient: QueryClient,
  serverId: string,
  maxLimit: number,
): ArchivedWorkspaceList | undefined {
  for (let index = ARCHIVE_ACTIVITY_LIMIT_STAGES.length - 1; index >= 0; index -= 1) {
    const stage = ARCHIVE_ACTIVITY_LIMIT_STAGES[index]!;
    if (stage > maxLimit) continue;
    const cached = queryClient.getQueryData<ArchivedWorkspaceList>(
      archivedWorkspacesQueryKey([serverId], stage),
    );
    if (cached !== undefined) return cached;
  }
  return undefined;
}

function highestCachedLimit(
  queryClient: QueryClient,
  serverId: string,
  targetLimit: number,
): number {
  for (let index = ARCHIVE_ACTIVITY_LIMIT_STAGES.length - 1; index >= 0; index -= 1) {
    const stage = ARCHIVE_ACTIVITY_LIMIT_STAGES[index]!;
    if (stage > targetLimit) continue;
    if (queryClient.getQueryData(archivedWorkspacesQueryKey([serverId], stage)) !== undefined) {
      return stage;
    }
  }
  return ARCHIVE_ACTIVITY_LIMIT_STAGES[0];
}

/**
 * Up to the last `days` of archived workspaces on the configured hosts, per day.
 *
 * Returns an empty three-month sheet right away while hosts connect or answer so the home screen
 * draws without waiting, then expands and darkens as each host delivers older history in stages.
 * Returns null only when no hosts are configured or every host is online without archive listing.
 */
export function useArchiveActivity(days: number | null): ArchiveActivity | null {
  const queryClient = useQueryClient();
  const hosts = useHosts();
  const serverIds = useMemo(() => hosts.map((host) => host.serverId), [hosts]);
  const connectionStatuses = useHostRuntimeConnectionStatuses(serverIds);
  const supportsList = useHostFeatureMap(serverIds, "archivedWorkspaceList");
  const [today] = useState(() => new Date());
  const [limitsByServer, setLimitsByServer] = useState<Record<string, number>>({});

  const targetLimit = days !== null ? days * ARCHIVE_ACTIVITY_ROWS_PER_DAY : 0;
  const windowStart = useMemo(
    () => (days !== null ? archiveActivityWindowStart(today, days) : null),
    [days, today],
  );

  const effectiveLimits = useMemo(
    () =>
      serverIds.map(
        (serverId) =>
          limitsByServer[serverId] ??
          (targetLimit > 0
            ? highestCachedLimit(queryClient, serverId, targetLimit)
            : ARCHIVE_ACTIVITY_LIMIT_STAGES[0]),
      ),
    [limitsByServer, queryClient, serverIds, targetLimit],
  );

  // Each host queries its own archived workspaces independently so a slow or connecting host never
  // blocks faster ones, and reconnects keep loaded rows on screen.
  const hostQueries = useFetchQueries(
    useMemo(
      () =>
        serverIds.map((serverId, index) => {
          const limit = effectiveLimits[index]!;
          return {
            queryKey: archivedWorkspacesQueryKey([serverId], limit),
            enabled:
              days !== null &&
              connectionStatuses.get(serverId) === "online" &&
              supportsList.get(serverId) === true,
            dataShape: "list" as const,
            staleTimeMs: 30_000,
            queryFn: () => {
              const client = getHostRuntimeStore().getClient(serverId);
              if (!client) throw new Error(`Host ${serverId} is not connected`);
              return fetchArchivedWorkspaces({ hosts: [{ serverId, client }], limit });
            },
          };
        }),
      [connectionStatuses, days, effectiveLimits, serverIds, supportsList],
    ),
  );

  // Advance any host that still has older archives within the requested window.
  useEffect(() => {
    if (days === null || windowStart === null) return;
    let updates: Record<string, number> | null = null;
    for (let index = 0; index < serverIds.length; index += 1) {
      const serverId = serverIds[index]!;
      const query = hostQueries[index];
      if (!query || query.isFetching || query.isPlaceholderData || query.isError || !query.data) {
        continue;
      }
      const { workspaces, hasMore } = query.data;
      if (!hasMore || workspaces.length === 0) continue;
      const oldest = workspaces[workspaces.length - 1]?.archivedAt;
      if (oldest && oldest < windowStart) continue;
      const nextLimit = nextArchiveActivityLimit(effectiveLimits[index]!, targetLimit);
      if (nextLimit === null) continue;
      updates ??= {};
      updates[serverId] = nextLimit;
    }
    if (!updates) return;
    const nextUpdates = updates;
    setLimitsByServer((current) => {
      let changed = false;
      const merged = { ...current };
      for (const [serverId, limit] of Object.entries(nextUpdates)) {
        if ((merged[serverId] ?? 0) < limit) {
          merged[serverId] = limit;
          changed = true;
        }
      }
      return changed ? merged : current;
    });
  }, [days, effectiveLimits, hostQueries, serverIds, targetLimit, windowStart]);

  const canShowSheet = useMemo(() => {
    if (serverIds.length === 0) return false;
    return serverIds.some(
      (serverId) =>
        connectionStatuses.get(serverId) !== "online" || supportsList.get(serverId) !== false,
    );
  }, [connectionStatuses, serverIds, supportsList]);

  const archivedAt = useMemo(
    () =>
      hostQueries.flatMap((query, index) => {
        const serverId = serverIds[index];
        if (!serverId || supportsList.get(serverId) === false) return [];
        const data =
          query.data ?? highestCachedWorkspaces(queryClient, serverId, effectiveLimits[index]!);
        return (data?.workspaces ?? []).map((workspace) => workspace.archivedAt);
      }),
    [effectiveLimits, hostQueries, queryClient, serverIds, supportsList],
  );

  const displayDays = days ?? ARCHIVE_ACTIVITY_RANGES[0];

  return useMemo(
    () => (canShowSheet ? buildArchiveActivity(archivedAt, today, displayDays) : null),
    [archivedAt, canShowSheet, displayDays, today],
  );
}
