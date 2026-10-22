import { describe, expect, it } from "vitest";
import { restoreWorkspaceAgent } from "./restore-agent";

function createClient(agentArchivedAt: string | null) {
  const calls: string[] = [];
  const client = {
    restoreWorkspace: async (workspaceId: string) => {
      calls.push(`restore:${workspaceId}`);
    },
    fetchAgent: async ({ agentId }: { agentId: string }) => {
      calls.push(`fetch:${agentId}`);
      return { agent: { id: agentId, archivedAt: agentArchivedAt }, project: null };
    },
    refreshAgent: async (agentId: string) => {
      calls.push(`refresh:${agentId}`);
      return { agentId, timelineSize: 0 };
    },
  };
  return { client: client as unknown as Parameters<typeof restoreWorkspaceAgent>[0], calls };
}

describe("restoreWorkspaceAgent", () => {
  it("restores the workspace and leaves an agent it brought back alone", async () => {
    const { client, calls } = createClient(null);

    await restoreWorkspaceAgent(client, { workspaceId: "ws-1", agentId: "agent-1" });

    expect(calls).toEqual(["restore:ws-1", "fetch:agent-1"]);
  });

  it("unarchives an agent that stayed archived after the workspace came back", async () => {
    const { client, calls } = createClient("2026-10-01T00:00:00.000Z");

    await restoreWorkspaceAgent(client, { workspaceId: "ws-1", agentId: "agent-1" });

    expect(calls).toEqual(["restore:ws-1", "fetch:agent-1", "refresh:agent-1"]);
  });

  it("does not touch the agent when the workspace restore fails", async () => {
    const { client, calls } = createClient("2026-10-01T00:00:00.000Z");
    client.restoreWorkspace = async () => {
      throw new Error("worktree conflict");
    };

    await expect(
      restoreWorkspaceAgent(client, { workspaceId: "ws-1", agentId: "agent-1" }),
    ).rejects.toThrow("worktree conflict");
    expect(calls).toEqual([]);
  });
});
