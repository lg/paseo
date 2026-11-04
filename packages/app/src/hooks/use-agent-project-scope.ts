import { buildProjectPreferenceScope } from "@/create-agent-preferences/preferences";
import { useSessionStore } from "@/stores/session-store";

export function useAgentProjectScope(
  serverId: string | null,
  agentId: string | null,
): string | null {
  return useSessionStore((state) => {
    const session = serverId ? state.sessions[serverId] : undefined;
    const workspaceId = agentId ? session?.agents?.get(agentId)?.workspaceId : undefined;
    const projectId = workspaceId ? session?.workspaces.get(workspaceId)?.projectId : undefined;
    return buildProjectPreferenceScope(serverId, projectId);
  });
}
