import type { AgentSnapshotPayload } from "./messages.js";
import type { PersistedProjectRecord, PersistedWorkspaceRecord } from "./workspace-registry.js";

/**
 * How many archived workspaces the app's sidebar would list after loading all of History. It
 * builds that list from History's archived agents, skipping workspaces that are still open and
 * agents with no project placement, so this counts by the same rules.
 */
export function countArchivedWorkspaces(input: {
  /** The agents History serves: archived included, background workspaces left out. */
  agents: readonly Pick<AgentSnapshotPayload, "archivedAt" | "workspaceId">[];
  workspaces: readonly Pick<PersistedWorkspaceRecord, "workspaceId" | "projectId" | "archivedAt">[];
  projects: readonly Pick<PersistedProjectRecord, "projectId">[];
}): number {
  const projectIds = new Set(input.projects.map((project) => project.projectId));
  const archivedWorkspaceIds = new Set(
    input.workspaces
      .filter((workspace) => workspace.archivedAt && projectIds.has(workspace.projectId))
      .map((workspace) => workspace.workspaceId),
  );
  const counted = new Set<string>();
  for (const agent of input.agents) {
    if (agent.archivedAt && agent.workspaceId && archivedWorkspaceIds.has(agent.workspaceId)) {
      counted.add(agent.workspaceId);
    }
  }
  return counted.size;
}
