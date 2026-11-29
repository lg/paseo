// @vitest-environment jsdom

import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { ProviderSubagentDescriptorPayload } from "@getpaseo/protocol/messages";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useSessionStore, type Agent } from "@/stores/session-store";
import type { TurnLiveness } from "@/timeline/turn-liveness";
import { useProviderSubagentStore } from "./provider-store";
import { useHasRunningSubagents } from "./use-has-running-subagents";

const SERVER_ID = "server-1";
const OTHER_SERVER_ID = "server-2";
const PARENT_ID = "parent-a";
const AGENT_TIMESTAMP = new Date("2026-03-08T10:00:00.000Z");

const OPEN_TURN: TurnLiveness = {
  phase: "open",
  turnId: "turn-1",
  startedAt: AGENT_TIMESTAMP,
  cancellationRequestId: null,
};
const IDLE_TURN: TurnLiveness = { phase: "idle", cancellationRequestId: null };

const AGENT_DEFAULTS: Agent = {
  serverId: SERVER_ID,
  id: "agent",
  provider: "codex",
  status: "idle",
  turn: IDLE_TURN,
  createdAt: AGENT_TIMESTAMP,
  updatedAt: AGENT_TIMESTAMP,
  lastUserMessageAt: null,
  lastActivityAt: AGENT_TIMESTAMP,
  capabilities: {
    supportsStreaming: true,
    supportsSessionPersistence: true,
    supportsDynamicModes: true,
    supportsMcpServers: true,
    supportsReasoningStream: true,
    supportsToolInvocations: true,
  },
  currentModeId: null,
  availableModes: [],
  pendingPermissions: [],
  persistence: null,
  runtimeInfo: undefined,
  lastUsage: undefined,
  lastError: null,
  title: "Agent",
  cwd: "/tmp/project",
  model: null,
  thinkingOptionId: undefined,
  requiresAttention: false,
  attentionReason: null,
  attentionTimestamp: null,
  archivedAt: null,
  parentAgentId: null,
  labels: {},
  projectPlacement: null,
};

function makeAgent(input: Partial<Agent> & Pick<Agent, "id">): Agent {
  return { ...AGENT_DEFAULTS, ...input };
}

function setAgents(serverId: string, agents: Agent[]): void {
  useSessionStore.getState().initializeSession(serverId, null as unknown as DaemonClient);
  useSessionStore.getState().setAgents(serverId, new Map(agents.map((agent) => [agent.id, agent])));
}

function finishPaseoChild(childId: string): void {
  useSessionStore
    .getState()
    .setAgents(SERVER_ID, (prev) =>
      new Map(prev).set(
        childId,
        makeAgent({ id: childId, parentAgentId: PARENT_ID, turn: IDLE_TURN }),
      ),
    );
}

function upsertProviderSubagent(
  serverId: string,
  input: Pick<ProviderSubagentDescriptorPayload, "id" | "parentAgentId" | "status">,
): void {
  useProviderSubagentStore.getState().applyUpdate(serverId, {
    kind: "upsert",
    subagent: {
      ...input,
      provider: "claude",
      title: "general-purpose",
      description: null,
      createdAt: "2026-03-08T10:01:00.000Z",
      updatedAt: "2026-03-08T10:02:00.000Z",
      toolCallId: `call-${input.id}`,
    },
  });
}

function renderParentHook() {
  return renderHook(() => useHasRunningSubagents(SERVER_ID, PARENT_ID));
}

afterEach(() => {
  useSessionStore.getState().clearSession(SERVER_ID);
  useSessionStore.getState().clearSession(OTHER_SERVER_ID);
  useProviderSubagentStore.setState({
    descriptors: new Map(),
    timelines: new Map(),
    hiddenFromTrack: new Set(),
    trackedParents: new Set(),
  });
});

describe("useHasRunningSubagents", () => {
  it("is false when the parent has no children", () => {
    setAgents(SERVER_ID, [makeAgent({ id: PARENT_ID })]);

    expect(renderParentHook().result.current).toBe(false);
  });

  it("is false when the server has no session", () => {
    expect(renderParentHook().result.current).toBe(false);
  });

  it("is true while a direct Paseo child has an open turn", () => {
    setAgents(SERVER_ID, [
      makeAgent({ id: PARENT_ID }),
      makeAgent({ id: "child", parentAgentId: PARENT_ID, status: "running", turn: OPEN_TURN }),
    ]);

    expect(renderParentHook().result.current).toBe(true);
  });

  it("ignores an archived Paseo child with an open turn", () => {
    setAgents(SERVER_ID, [
      makeAgent({ id: PARENT_ID }),
      makeAgent({
        id: "child",
        parentAgentId: PARENT_ID,
        status: "running",
        turn: OPEN_TURN,
        archivedAt: new Date("2026-03-08T10:05:00.000Z"),
      }),
    ]);

    expect(renderParentHook().result.current).toBe(false);
  });

  it("ignores a Paseo child whose turn is closed", () => {
    setAgents(SERVER_ID, [
      makeAgent({ id: PARENT_ID }),
      makeAgent({ id: "child", parentAgentId: PARENT_ID, turn: IDLE_TURN }),
    ]);

    expect(renderParentHook().result.current).toBe(false);
  });

  it("ignores running Paseo children of another parent or on another server", () => {
    setAgents(SERVER_ID, [
      makeAgent({ id: PARENT_ID }),
      makeAgent({ id: "parent-b" }),
      makeAgent({ id: "child", parentAgentId: "parent-b", status: "running", turn: OPEN_TURN }),
    ]);
    setAgents(OTHER_SERVER_ID, [
      makeAgent({ id: PARENT_ID, serverId: OTHER_SERVER_ID }),
      makeAgent({
        id: "child",
        serverId: OTHER_SERVER_ID,
        parentAgentId: PARENT_ID,
        status: "running",
        turn: OPEN_TURN,
      }),
    ]);

    expect(renderParentHook().result.current).toBe(false);
  });

  it("is true while a cross-host Paseo child of this parent is running", () => {
    setAgents(SERVER_ID, [makeAgent({ id: PARENT_ID })]);
    setAgents(OTHER_SERVER_ID, [
      makeAgent({
        id: "remote-child",
        serverId: OTHER_SERVER_ID,
        parentAgentId: null,
        labels: {
          "paseo.parent-agent-id": PARENT_ID,
          "paseo.parent-server-id": SERVER_ID,
        },
        status: "running",
        turn: OPEN_TURN,
      }),
    ]);

    expect(renderParentHook().result.current).toBe(true);
  });

  it("is true while a Paseo child has running background work or awaits delegations", () => {
    setAgents(SERVER_ID, [
      makeAgent({ id: PARENT_ID }),
      makeAgent({
        id: "child-bg",
        parentAgentId: PARENT_ID,
        turn: IDLE_TURN,
        backgroundWork: { count: 1 },
      }),
    ]);
    expect(renderParentHook().result.current).toBe(true);

    setAgents(SERVER_ID, [
      makeAgent({ id: PARENT_ID }),
      makeAgent({
        id: "child-delegating",
        parentAgentId: PARENT_ID,
        turn: IDLE_TURN,
        awaitingDelegations: true,
      }),
    ]);
    expect(renderParentHook().result.current).toBe(true);
  });

  it("ignores running background Paseo children", () => {
    setAgents(SERVER_ID, [
      makeAgent({ id: PARENT_ID }),
      makeAgent({
        id: "bg-child",
        parentAgentId: PARENT_ID,
        background: true,
        status: "running",
        turn: OPEN_TURN,
      }),
    ]);

    expect(renderParentHook().result.current).toBe(false);
  });

  it("is true while a provider subagent of the parent is running", () => {
    setAgents(SERVER_ID, [makeAgent({ id: PARENT_ID })]);
    upsertProviderSubagent(SERVER_ID, {
      id: "provider-child",
      parentAgentId: PARENT_ID,
      status: "running",
    });

    expect(renderParentHook().result.current).toBe(true);
  });

  it("ignores finished provider subagents of the parent", () => {
    setAgents(SERVER_ID, [makeAgent({ id: PARENT_ID })]);
    upsertProviderSubagent(SERVER_ID, {
      id: "completed-child",
      parentAgentId: PARENT_ID,
      status: "completed",
    });
    upsertProviderSubagent(SERVER_ID, {
      id: "failed-child",
      parentAgentId: PARENT_ID,
      status: "failed",
    });
    upsertProviderSubagent(SERVER_ID, {
      id: "canceled-child",
      parentAgentId: PARENT_ID,
      status: "canceled",
    });

    expect(renderParentHook().result.current).toBe(false);
  });

  it("ignores running provider subagents of another parent or on another server", () => {
    setAgents(SERVER_ID, [makeAgent({ id: PARENT_ID })]);
    upsertProviderSubagent(SERVER_ID, {
      id: "provider-child",
      parentAgentId: "parent-b",
      status: "running",
    });
    upsertProviderSubagent(SERVER_ID, {
      id: "prefix-child",
      parentAgentId: `${PARENT_ID}-suffix`,
      status: "running",
    });
    upsertProviderSubagent(OTHER_SERVER_ID, {
      id: "provider-child",
      parentAgentId: PARENT_ID,
      status: "running",
    });

    expect(renderParentHook().result.current).toBe(false);
  });

  it("turns false once a running Paseo child finishes its turn", () => {
    setAgents(SERVER_ID, [
      makeAgent({ id: PARENT_ID }),
      makeAgent({ id: "child", parentAgentId: PARENT_ID, status: "running", turn: OPEN_TURN }),
    ]);
    const { result } = renderParentHook();
    expect(result.current).toBe(true);

    act(() => finishPaseoChild("child"));

    expect(result.current).toBe(false);
  });

  it("follows a provider subagent from running to completed", () => {
    setAgents(SERVER_ID, [makeAgent({ id: PARENT_ID })]);
    const { result } = renderParentHook();
    expect(result.current).toBe(false);

    act(() => {
      upsertProviderSubagent(SERVER_ID, {
        id: "provider-child",
        parentAgentId: PARENT_ID,
        status: "running",
      });
    });
    expect(result.current).toBe(true);

    act(() => {
      upsertProviderSubagent(SERVER_ID, {
        id: "provider-child",
        parentAgentId: PARENT_ID,
        status: "completed",
      });
    });
    expect(result.current).toBe(false);
  });

  it("stays true while a provider subagent runs after the Paseo child finishes", () => {
    setAgents(SERVER_ID, [
      makeAgent({ id: PARENT_ID }),
      makeAgent({ id: "child", parentAgentId: PARENT_ID, status: "running", turn: OPEN_TURN }),
    ]);
    upsertProviderSubagent(SERVER_ID, {
      id: "provider-child",
      parentAgentId: PARENT_ID,
      status: "running",
    });
    const { result } = renderParentHook();
    expect(result.current).toBe(true);

    act(() => finishPaseoChild("child"));
    expect(result.current).toBe(true);

    act(() => {
      upsertProviderSubagent(SERVER_ID, {
        id: "provider-child",
        parentAgentId: PARENT_ID,
        status: "completed",
      });
    });
    expect(result.current).toBe(false);
  });
});
