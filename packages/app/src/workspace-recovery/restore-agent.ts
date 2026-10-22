import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";

type RecoveryClient = Pick<DaemonClient, "restoreWorkspace" | "fetchAgent" | "refreshAgent">;

/**
 * Brings back an archived workspace and the agent opened in it. Unarchiving a workspace only
 * brings back the agents archived together with it, so an agent whose tab was closed earlier is
 * unarchived on its own afterwards.
 */
export async function restoreWorkspaceAgent(
  client: RecoveryClient,
  input: { workspaceId: string; agentId: string },
): Promise<void> {
  await client.restoreWorkspace(input.workspaceId);
  const result = await client.fetchAgent({ agentId: input.agentId });
  if (result?.agent.archivedAt) {
    await client.refreshAgent(input.agentId);
  }
}
