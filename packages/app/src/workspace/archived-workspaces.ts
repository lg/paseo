import type { QueryClient } from "@tanstack/react-query";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type {
  ArchivedWorkspacePayload,
  ProjectPlacementPayload,
} from "@getpaseo/protocol/messages";
import { agentHistoryQueryKey, allAgentHistoryQueryRootKey } from "@/hooks/agent-history-query-key";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { normalizeWorkspaceOpaqueId } from "@/utils/workspace-identity";

export interface ArchivedWorkspace {
  /** `serverId:workspaceId`, the same key as the workspace's sidebar row. */
  key: string;
  serverId: string;
  workspaceId: string;
  /** The workspace's latest agent. Opening it is what offers to unarchive the workspace. */
  agentId: string;
  name: string;
  branch: string | null;
  projectId: string;
  projectName: string;
  iconWorkingDir: string;
  archivedAt: Date;
}

/**
 * Placements carry the workspace's stored name, which for an untitled workspace is often just the
 * project name. The sidebar names those after their branch or folder, so this does too.
 */
function placementWorkspaceName(placement: ProjectPlacementPayload): string {
  if (placement.workspaceName && placement.workspaceName !== placement.projectName) {
    return placement.workspaceName;
  }
  const branch = placement.checkout.currentBranch?.trim();
  if (branch && branch.toUpperCase() !== "HEAD") return branch;
  const segments = placement.checkout.cwd.replace(/\\/g, "/").split("/").filter(Boolean);
  return segments[segments.length - 1] ?? placement.projectName;
}

function archivedWorkspace(input: {
  serverId: string;
  workspaceId: string;
  agentId: string;
  placement: ProjectPlacementPayload;
  archivedAt: Date;
}): ArchivedWorkspace {
  const { placement } = input;
  const { checkout } = placement;
  return {
    key: `${input.serverId}:${input.workspaceId}`,
    serverId: input.serverId,
    workspaceId: input.workspaceId,
    agentId: input.agentId,
    name: placementWorkspaceName(placement),
    branch: checkout.currentBranch,
    // The daemon fills projectKey with the project id.
    projectId: placement.projectKey,
    projectName: placement.projectName,
    iconWorkingDir: checkout.mainRepoRoot ?? checkout.worktreeRoot ?? checkout.cwd,
    archivedAt: input.archivedAt,
  };
}

export function archivedWorkspaceFromPayload(
  serverId: string,
  payload: ArchivedWorkspacePayload,
): ArchivedWorkspace {
  return archivedWorkspace({
    serverId,
    workspaceId: payload.workspaceId,
    agentId: payload.agentId,
    placement: payload.placement,
    archivedAt: new Date(payload.archivedAt),
  });
}

export function sortByNewestArchive(workspaces: ArchivedWorkspace[]): ArchivedWorkspace[] {
  return workspaces.sort((left, right) => right.archivedAt.getTime() - left.archivedAt.getTime());
}

export interface ArchivedWorkspaceList {
  workspaces: ArchivedWorkspace[];
  /** Some host has older archived workspaces past the requested limit. */
  hasMore: boolean;
}

export type ArchivedWorkspaceListClient = Pick<DaemonClient, "listArchivedWorkspaces">;

const ARCHIVED_WORKSPACES_QUERY_ROOT = ["archivedWorkspaces"] as const;

export function archivedWorkspacesQueryKey(serverIds: readonly string[], limit: number) {
  return [...ARCHIVED_WORKSPACES_QUERY_ROOT, [...serverIds].sort(), limit] as const;
}

/**
 * The newest `limit` archived workspaces from each host, merged newest first. A host that fails
 * leaves its rows out rather than blanking the others.
 */
export async function fetchArchivedWorkspaces(input: {
  hosts: readonly { serverId: string; client: ArchivedWorkspaceListClient }[];
  limit: number;
}): Promise<ArchivedWorkspaceList> {
  const results = await Promise.allSettled(
    input.hosts.map(async ({ serverId, client }) => ({
      serverId,
      page: await client.listArchivedWorkspaces(input.limit),
    })),
  );
  const pages = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  if (pages.length === 0 && input.hosts.length > 0) {
    throw new Error("No connected hosts could list archived workspaces");
  }
  return {
    workspaces: sortByNewestArchive(
      pages.flatMap(({ serverId, page }) =>
        page.workspaces.map((payload) => archivedWorkspaceFromPayload(serverId, payload)),
      ),
    ),
    hasMore: pages.some(({ page }) => page.hasMore),
  };
}

// COMPAT(archivedWorkspaceList): added in v0.15.1, remove after 2027-05-04 with the History path.
/**
 * For hosts that can't list archived workspaces: the workspaces behind History's archived agents,
 * newest archive first. A workspace still listed is skipped, since closing a tab archives its agent
 * without archiving the workspace.
 */
export function archivedWorkspacesFromHistory(
  agents: readonly AggregatedAgent[],
  listedWorkspaceKeys: { has: (key: string) => boolean },
): ArchivedWorkspace[] {
  const byKey = new Map<string, ArchivedWorkspace>();
  for (const agent of agents) {
    const workspaceId = normalizeWorkspaceOpaqueId(agent.workspaceId);
    if (!workspaceId || !agent.archivedAt) continue;
    const key = `${agent.serverId}:${workspaceId}`;
    if (listedWorkspaceKeys.has(key)) continue;
    const existing = byKey.get(key);
    if (existing && existing.archivedAt >= agent.archivedAt) continue;
    if (!agent.projectPlacement) continue;
    byKey.set(
      key,
      archivedWorkspace({
        serverId: agent.serverId,
        workspaceId,
        agentId: agent.id,
        placement: agent.projectPlacement,
        archivedAt: agent.archivedAt,
      }),
    );
  }
  return sortByNewestArchive([...byKey.values()]);
}

/**
 * The divider label above a day of History: "Today", "Yesterday", then the date. Callers with
 * translations pass their own names for the two relative days.
 */
export function archivedDayLabel(
  archivedAt: Date,
  now: Date = new Date(),
  names: { today: string; yesterday: string } = { today: "Today", yesterday: "Yesterday" },
): string {
  const dayKey = archivedDayKey(archivedAt);
  if (dayKey === archivedDayKey(now)) return names.today;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dayKey === archivedDayKey(yesterday)) return names.yesterday;
  return archivedAt.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(archivedAt.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** The local day an archive happened on, as a key that changes at midnight. */
export function archivedDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

interface AgentHistoryCache {
  pages: { agents: AggregatedAgent[] }[];
}

/**
 * Shows a workspace as archived right away instead of after the daemon answers and the lists
 * refetch: a row at the top of the archived list, and its agents marked archived in the cached
 * History pages that hosts without the list still build it from. Without a placement and an agent
 * to open there is no row to draw, so it waits for the refetch.
 */
export function markWorkspaceArchivedInCaches(
  queryClient: QueryClient,
  input: {
    serverId: string;
    workspaceId: string;
    archivedAt: Date;
    placement: ProjectPlacementPayload | null;
    agentId: string | null;
  },
): void {
  const workspaceId = normalizeWorkspaceOpaqueId(input.workspaceId) ?? input.workspaceId;
  const { placement, agentId } = input;
  if (placement && agentId) {
    const row = archivedWorkspace({
      serverId: input.serverId,
      workspaceId,
      agentId,
      placement,
      archivedAt: input.archivedAt,
    });
    updateArchivedListCache(queryClient, input.serverId, (workspaces) => [
      row,
      ...workspaces.filter((workspace) => workspace.key !== row.key),
    ]);
  }
  updateHistoryCacheAgents(queryClient, input.serverId, (agents) =>
    agents.map((agent) =>
      agent.serverId === input.serverId &&
      !agent.archivedAt &&
      normalizeWorkspaceOpaqueId(agent.workspaceId) === workspaceId
        ? { ...agent, archivedAt: input.archivedAt }
        : agent,
    ),
  );
}

/**
 * Inserts an authoritative archived workspace payload received on a `workspace_update` removal
 * into the archived-list and history caches in the same commit that removes the live row.
 */
export function upsertArchivedWorkspacePayloadInCaches(
  queryClient: QueryClient,
  serverId: string,
  payload: ArchivedWorkspacePayload,
): void {
  markWorkspaceArchivedInCaches(queryClient, {
    serverId,
    workspaceId: payload.workspaceId,
    archivedAt: new Date(payload.archivedAt),
    placement: payload.placement,
    agentId: payload.agentId,
  });
}

/** Takes a deleted workspace's row out of the archived list and its agents out of History. */
export function removeWorkspaceFromArchivedCaches(
  queryClient: QueryClient,
  input: { serverId: string; workspaceId: string },
): void {
  const workspaceId = normalizeWorkspaceOpaqueId(input.workspaceId) ?? input.workspaceId;
  updateArchivedListCache(queryClient, input.serverId, (workspaces) =>
    workspaces.filter((workspace) => workspace.key !== `${input.serverId}:${workspaceId}`),
  );
  updateHistoryCacheAgents(queryClient, input.serverId, (agents) =>
    agents.filter(
      (agent) =>
        agent.serverId !== input.serverId ||
        normalizeWorkspaceOpaqueId(agent.workspaceId) !== workspaceId,
    ),
  );
}

function archivedListQueryIncludesServer(queryKey: readonly unknown[], serverId: string): boolean {
  const serverIds = queryKey[1];
  return !Array.isArray(serverIds) || serverIds.includes(serverId);
}

function updateArchivedListCache(
  queryClient: QueryClient,
  serverId: string,
  updateWorkspaces: (workspaces: ArchivedWorkspace[]) => ArchivedWorkspace[],
): void {
  queryClient.setQueriesData<ArchivedWorkspaceList>(
    {
      queryKey: ARCHIVED_WORKSPACES_QUERY_ROOT,
      predicate: (query) => archivedListQueryIncludesServer(query.queryKey, serverId),
    },
    (current) => current && { ...current, workspaces: updateWorkspaces(current.workspaces) },
  );
}

function updateHistoryCacheAgents(
  queryClient: QueryClient,
  serverId: string,
  updateAgents: (agents: AggregatedAgent[]) => AggregatedAgent[],
): void {
  const update = (current: AgentHistoryCache | undefined) =>
    current && {
      ...current,
      pages: current.pages.map((page) => ({ ...page, agents: updateAgents(page.agents) })),
    };
  queryClient.setQueriesData<AgentHistoryCache>(
    { queryKey: agentHistoryQueryKey(serverId) },
    update,
  );
  queryClient.setQueriesData<AgentHistoryCache>(
    { queryKey: allAgentHistoryQueryRootKey() },
    update,
  );
}

export function invalidateArchivedWorkspacesForServer(
  queryClient: QueryClient,
  serverId: string,
): void {
  void queryClient.invalidateQueries({
    queryKey: ARCHIVED_WORKSPACES_QUERY_ROOT,
    predicate: (query) => archivedListQueryIncludesServer(query.queryKey, serverId),
  });
}

export function refetchArchivedWorkspaces(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ARCHIVED_WORKSPACES_QUERY_ROOT });
  void queryClient.invalidateQueries({ queryKey: allAgentHistoryQueryRootKey() });
}
