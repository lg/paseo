import { useSessionStore } from "@/stores/session-store";
import { useProviderSubagentStore } from "./provider-store";

/**
 * True while a direct Paseo subagent or any provider subagent of this agent is still working.
 * Claude's background subagents keep running after the parent's turn has ended, so the parent's
 * own status reads idle while work is still going on under it.
 */
export function useHasRunningSubagents(serverId: string, agentId: string): boolean {
  const hasRunningPaseoChild = useSessionStore((state) => {
    const agents = state.sessions[serverId]?.agents;
    if (!agents) return false;
    for (const agent of agents.values()) {
      if (agent.parentAgentId === agentId && !agent.archivedAt && agent.turn.phase === "open") {
        return true;
      }
    }
    return false;
  });
  const hasRunningProviderChild = useProviderSubagentStore((state) => {
    const prefix = `${serverId}\0${agentId}\0`;
    for (const [key, subagent] of state.descriptors) {
      if (key.startsWith(prefix) && subagent.status === "running") return true;
    }
    return false;
  });
  return hasRunningPaseoChild || hasRunningProviderChild;
}
