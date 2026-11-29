import { useShallow } from "zustand/shallow";
import { useTranslation } from "react-i18next";
import { i18n } from "@/i18n/i18next";
import { useProviderIcon } from "@/components/provider-icons";
import type { PanelDescriptor } from "@/panels/panel-registry";
import { useSessionStore, selectAgentTurnPresentation, type Agent } from "@/stores/session-store";
import { useHasRunningSubagents } from "@/subagents/use-has-running-subagents";
import { deriveSidebarStateBucket } from "@/utils/sidebar-agent-state";

function formatProviderLabel(provider: Agent["provider"]): string {
  if (!provider) {
    return "Agent";
  }
  return provider
    .split(/[-_\s]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function resolveAgentLabel(title: string | null | undefined): string | null {
  if (typeof title !== "string") {
    return null;
  }
  const normalized = title.trim();
  if (!normalized) {
    return null;
  }
  if (normalized.toLowerCase() === "new agent") {
    return null;
  }
  return normalized;
}

export function useAgentDescriptor(
  target: { kind: "agent"; agentId: string },
  context: { serverId: string },
): PanelDescriptor {
  useTranslation();
  const descriptorState = useSessionStore(
    useShallow((state) => {
      const session = state.sessions[context.serverId];
      const agent =
        session?.agents?.get(target.agentId) ?? session?.agentDetails?.get(target.agentId) ?? null;
      const isTurnActive = selectAgentTurnPresentation(session, target.agentId).isActive;
      if (!agent) {
        return {
          provider: "codex" as Agent["provider"],
          title: null,
          status: null,
          backgroundWork: undefined,
          awaitingDelegations: undefined,
          pendingPermissionCount: 0,
          requiresAttention: false,
          attentionReason: null,
          isTurnActive,
        };
      }
      return {
        provider: agent.provider,
        title: agent.title,
        status: agent.status,
        backgroundWork: agent.backgroundWork,
        awaitingDelegations: agent.awaitingDelegations,
        pendingPermissionCount: agent.pendingPermissions.length,
        requiresAttention: agent.requiresAttention ?? false,
        attentionReason: agent.attentionReason ?? null,
        isTurnActive,
      };
    }),
  );
  const hasRunningSubagents = useHasRunningSubagents(context.serverId, target.agentId);
  const icon = useProviderIcon(descriptorState.provider, context.serverId);
  return buildAgentDescriptor({
    ...descriptorState,
    isTurnActive:
      descriptorState.isTurnActive || (hasRunningSubagents && descriptorState.status === "idle"),
    icon,
  });
}

export function buildAgentDescriptor(input: {
  provider: Agent["provider"];
  title: string | null;
  status: Agent["status"] | null;
  backgroundWork?: Agent["backgroundWork"];
  awaitingDelegations?: Agent["awaitingDelegations"];
  pendingPermissionCount: number;
  requiresAttention: boolean;
  attentionReason: Agent["attentionReason"];
  isTurnActive: boolean;
  icon: PanelDescriptor["icon"];
}): PanelDescriptor {
  const provider = input.provider;
  const label = resolveAgentLabel(input.title);
  const statusBucket = input.status
    ? deriveSidebarStateBucket({
        status: input.isTurnActive ? "running" : input.status,
        backgroundWork: input.backgroundWork,
        awaitingDelegations: input.awaitingDelegations,
        pendingPermissionCount: input.pendingPermissionCount,
        requiresAttention: input.requiresAttention,
        attentionReason: input.attentionReason,
      })
    : null;
  const hasRunningBackgroundWork =
    (input.backgroundWork?.runningCount ?? input.backgroundWork?.count ?? 0) > 0;

  return {
    label: label ?? "",
    subtitle:
      statusBucket === "running" &&
      !input.isTurnActive &&
      input.status !== "running" &&
      hasRunningBackgroundWork
        ? i18n.t("message.backgroundWork.running")
        : `${formatProviderLabel(provider)} agent`,
    tooltip: label ?? `${formatProviderLabel(provider)} agent`,
    titleState: label ? "ready" : "loading",
    icon: input.icon,
    statusBucket,
  };
}
