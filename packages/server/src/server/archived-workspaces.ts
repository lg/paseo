import type { StoredAgentRecord } from "./agent/agent-storage.js";
import type { PersistedProjectRecord, PersistedWorkspaceRecord } from "./workspace-registry.js";

export interface ArchivedWorkspaceEntry {
  workspace: PersistedWorkspaceRecord & { archivedAt: string };
  /**
   * The workspace's most recently updated agent, which the app opens to show it. Archive state
   * doesn't matter: a message sent after the workspace was archived unarchives the agent but
   * leaves the workspace archived.
   */
  agentId: string;
}

/**
 * The archived workspaces the sidebar's Archived group lists, newest archive first. Background
 * workspaces stay out, like they do from the live list. So do workspaces whose project is gone,
 * since a row needs its project's name and icon, and workspaces with no agents left, which is what
 * deleting one from the group leaves behind.
 */
export function selectArchivedWorkspaces(input: {
  workspaces: readonly PersistedWorkspaceRecord[];
  projects: readonly Pick<PersistedProjectRecord, "projectId">[];
  agents: readonly Pick<StoredAgentRecord, "id" | "workspaceId" | "updatedAt" | "internal">[];
}): ArchivedWorkspaceEntry[] {
  const projectIds = new Set(input.projects.map((project) => project.projectId));
  const latestAgent = new Map<string, { id: string; updatedAt: string }>();
  for (const agent of input.agents) {
    if (!agent.workspaceId || agent.internal) continue;
    const current = latestAgent.get(agent.workspaceId);
    if (!current || agent.updatedAt > current.updatedAt) {
      latestAgent.set(agent.workspaceId, { id: agent.id, updatedAt: agent.updatedAt });
    }
  }
  const entries: ArchivedWorkspaceEntry[] = [];
  for (const workspace of input.workspaces) {
    const agent = latestAgent.get(workspace.workspaceId);
    if (!workspace.archivedAt || workspace.background || !agent) continue;
    if (!projectIds.has(workspace.projectId)) continue;
    entries.push({
      workspace: { ...workspace, archivedAt: workspace.archivedAt },
      agentId: agent.id,
    });
  }
  return entries.sort(
    (left, right) =>
      right.workspace.archivedAt.localeCompare(left.workspace.archivedAt) ||
      left.workspace.workspaceId.localeCompare(right.workspace.workspaceId),
  );
}
