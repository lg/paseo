import { getParentAddressFromLabels } from "@getpaseo/protocol/agent-labels";
import { isAgentRunning } from "@getpaseo/protocol/agent-state-bucket";
import { useSessionStore } from "@/stores/session-store";
import { useProviderSubagentStore } from "./provider-store";

/**
 * True while a direct Paseo subagent (local or cross-host) or any provider subagent of this agent
 * is still working. Claude's background subagents and delegated Paseo agents can keep running after
 * the parent's turn has ended, so the parent's own status reads idle while work is still going on.
 */
export function useHasRunningSubagents(serverId: string, agentId: string): boolean {
  const hasRunningPaseoChild = useSessionStore((state) => {
    for (const [childServerId, session] of Object.entries(state.sessions)) {
      for (const agent of session.agents.values()) {
        if (agent.archivedAt || agent.background) continue;
        const parent =
          getParentAddressFromLabels(agent.labels, childServerId) ??
          (agent.parentAgentId ? { serverId: childServerId, agentId: agent.parentAgentId } : null);
        if (parent?.serverId !== serverId || parent.agentId !== agentId) continue;
        if (
          isAgentRunning({
            status: agent.turn.phase === "open" ? "running" : "idle",
            backgroundWork: agent.backgroundWork,
            awaitingDelegations: agent.awaitingDelegations,
          })
        ) {
          return true;
        }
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
