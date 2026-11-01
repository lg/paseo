import { useEffect, useMemo } from "react";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useShallow } from "zustand/shallow";
import { useFetchQuery } from "@/data/query";
import {
  getHostRuntimeStore,
  useHostRuntimeConnectionStatuses,
  useHosts,
} from "@/runtime/host-runtime";
import { updateAggregatedSchedulesData } from "@/hooks/use-schedule-mutations";
import { selectHostFeature } from "@/runtime/host-features";
import { useSessionStore } from "@/stores/session-store";
import {
  applyScheduleUpdate,
  fetchAggregatedSchedules,
  type FetchAggregatedSchedulesState,
  type ScheduleUpdatePayload,
  schedulesQueryBaseKey,
  type AggregateLoadState,
  type AggregatedSchedule,
  type ScheduleHostWarning,
  type ScheduleHostInput,
} from "@/schedules/aggregated-schedules";

export type {
  AggregateLoadState,
  AggregatedSchedule,
  ScheduleHostWarning,
} from "@/schedules/aggregated-schedules";

export function schedulesQueryKey(serverIds: readonly string[]) {
  return [...schedulesQueryBaseKey, [...serverIds].sort().join("|")] as const;
}

export interface UseSchedulesResult {
  loadState: AggregateLoadState<AggregatedSchedule>;
  hostWarnings: ScheduleHostWarning[];
  isError: boolean;
  error: Error | null;
  refetch: () => void;
  isRefetching: boolean;
}

export function useSchedules(): UseSchedulesResult {
  const hosts = useHosts();
  const runtime = getHostRuntimeStore();
  const hostInputs = useMemo<ScheduleHostInput[]>(
    () => hosts.map((host) => ({ serverId: host.serverId, serverName: host.label })),
    [hosts],
  );
  const serverIds = useMemo(() => hostInputs.map((host) => host.serverId), [hostInputs]);
  const connectionStatuses = useHostRuntimeConnectionStatuses(serverIds);
  const connectionStatusKey = useMemo(
    () => serverIds.map((serverId) => connectionStatuses.get(serverId) ?? "connecting").join("|"),
    [connectionStatuses, serverIds],
  );

  useScheduleUpdates(hostInputs);

  const query = useFetchQuery({
    queryKey: [...schedulesQueryKey(serverIds), connectionStatusKey],
    queryFn: () => fetchAggregatedSchedules({ hosts: hostInputs, runtime }),
    dataShape: "list",
    staleTimeMs: 5_000,
  });

  let loadState: AggregateLoadState<AggregatedSchedule>;
  if (query.data?.status === "connecting") {
    loadState = { status: "connecting" };
  } else if (query.data?.status === "loaded") {
    loadState = { status: "loaded", data: query.data.data };
  } else {
    loadState = { status: "loading" };
  }

  return {
    loadState,
    hostWarnings: query.data?.status === "loaded" ? query.data.hostWarnings : [],
    isError: query.isError,
    error: query.error,
    refetch: () => {
      void query.refetch();
    },
    isRefetching: query.isRefetching,
  };
}

/**
 * Keeps the schedules list live on hosts that push `schedule.update`, including schedules agents
 * create over MCP and each run moving `nextRunAt`. Other hosts refresh on mount, reconnect and the
 * app's own edits.
 */
function useScheduleUpdates(hosts: readonly ScheduleHostInput[]): void {
  const queryClient = useQueryClient();
  // The client changes when a host reconnects with a new session, which needs a new subscription.
  const clients = useSessionStore(
    useShallow((state) =>
      hosts.map((host) =>
        selectHostFeature(state, host.serverId, "scheduleUpdates")
          ? (state.sessions[host.serverId]?.client ?? null)
          : null,
      ),
    ),
  );

  useEffect(() => {
    const releases = hosts.flatMap((host, index) => {
      const client = clients[index];
      if (!client) return [];
      const observation = client.observeEvents(["schedule.update"]);
      observation.subscribe({
        // Covers changes made while the subscription was down.
        snapshot: () => {
          void queryClient.invalidateQueries({ queryKey: schedulesQueryBaseKey });
        },
        update: (message) => {
          if (message.type === "schedule.update")
            applyScheduleUpdateToQueries(queryClient, host, message.payload);
        },
      });
      return [() => void observation.release().catch(console.error)];
    });
    return () => {
      for (const release of releases) release();
    };
  }, [clients, hosts, queryClient]);
}

function applyScheduleUpdateToQueries(
  queryClient: QueryClient,
  host: ScheduleHostInput,
  update: ScheduleUpdatePayload,
): void {
  queryClient.setQueriesData<FetchAggregatedSchedulesState>(
    { queryKey: schedulesQueryBaseKey },
    (current) =>
      updateAggregatedSchedulesData(current, (schedules) =>
        applyScheduleUpdate(schedules, host, update),
      ),
  );
}
