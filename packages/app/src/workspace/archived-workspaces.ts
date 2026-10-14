import type { QueryClient } from "@tanstack/react-query";
import { agentHistoryQueryKey, allAgentHistoryQueryRootKey } from "@/hooks/agent-history-query-key";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { normalizeWorkspaceOpaqueId } from "@/utils/workspace-identity";

export interface ArchivedWorkspace {
  /** `serverId:workspaceId`, the same key as the workspace's sidebar row. */
  key: string;
  serverId: string;
  workspaceId: string;
  /** The workspace's last archived agent. Opening it is what offers to unarchive the workspace. */
  agentId: string;
  name: string;
  branch: string | null;
  projectId: string;
  projectName: string;
  iconWorkingDir: string;
  archivedAt: Date;
}

type ProjectPlacement = NonNullable<AggregatedAgent["projectPlacement"]>;

/**
 * History carries the workspace's stored name, which for an untitled workspace is often just the
 * project name. The sidebar names those after their branch or folder, so this does too.
 */
function historyWorkspaceName(placement: ProjectPlacement): string {
  if (placement.workspaceName && placement.workspaceName !== placement.projectName) {
    return placement.workspaceName;
  }
  const branch = placement.checkout.currentBranch?.trim();
  if (branch && branch.toUpperCase() !== "HEAD") return branch;
  const segments = placement.checkout.cwd.replace(/\\/g, "/").split("/").filter(Boolean);
  return segments[segments.length - 1] ?? placement.projectName;
}

function archivedWorkspaceFromAgent(
  agent: AggregatedAgent,
  workspaceId: string,
): ArchivedWorkspace | null {
  const placement = agent.projectPlacement;
  if (!placement || !agent.archivedAt) return null;
  const { checkout } = placement;
  return {
    key: `${agent.serverId}:${workspaceId}`,
    serverId: agent.serverId,
    workspaceId,
    agentId: agent.id,
    name: historyWorkspaceName(placement),
    branch: checkout.currentBranch,
    // The daemon fills projectKey with the project id.
    projectId: placement.projectKey,
    projectName: placement.projectName,
    iconWorkingDir: checkout.mainRepoRoot ?? checkout.worktreeRoot ?? checkout.cwd,
    archivedAt: agent.archivedAt,
  };
}

/**
 * The workspaces behind History's archived agents, newest archive first. A workspace still listed
 * is skipped, since closing a tab archives its agent without archiving the workspace.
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
    const workspace = archivedWorkspaceFromAgent(agent, workspaceId);
    if (workspace) byKey.set(key, workspace);
  }
  return [...byKey.values()].sort(
    (left, right) => right.archivedAt.getTime() - left.archivedAt.getTime(),
  );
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
 * Marks a workspace's agents archived in the cached History pages, so the workspace shows up as
 * archived right away instead of after the daemon answers and History refetches.
 */
export function markWorkspaceArchivedInHistoryCache(
  queryClient: QueryClient,
  input: { serverId: string; workspaceId: string; archivedAt: Date },
): void {
  const workspaceId = normalizeWorkspaceOpaqueId(input.workspaceId) ?? input.workspaceId;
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

/** Drops a deleted workspace's agents from the cached History pages, which takes its row away. */
export function removeWorkspaceFromHistoryCache(
  queryClient: QueryClient,
  input: { serverId: string; workspaceId: string },
): void {
  const workspaceId = normalizeWorkspaceOpaqueId(input.workspaceId) ?? input.workspaceId;
  updateHistoryCacheAgents(queryClient, input.serverId, (agents) =>
    agents.filter(
      (agent) =>
        agent.serverId !== input.serverId ||
        normalizeWorkspaceOpaqueId(agent.workspaceId) !== workspaceId,
    ),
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

export function refetchAgentHistory(queryClient: QueryClient, serverId: string): void {
  void queryClient.invalidateQueries({ queryKey: agentHistoryQueryKey(serverId) });
  void queryClient.invalidateQueries({ queryKey: allAgentHistoryQueryRootKey() });
}
