import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DaemonConnectionError } from "@getpaseo/client/internal/daemon-client";
import { resolveCallerAgentId as resolveRunCallerAgentId } from "../../utils/caller-agent.js";
import {
  resolveExistingRunWorkspace,
  resolveRunModelConfig,
  runAgent,
  runRunCommand,
  waitsForFinish,
  type AgentRunOptions,
  type RunCommandClient,
} from "./run";

const daemonTarget = { kind: "endpoint" as const, host: "example.test:12345" };

// Answers fetchAgent the way a daemon does: an unknown id is an error.
function daemonWithAgents(...agentIds: string[]) {
  return {
    async fetchAgent({ agentId }: { agentId: string }) {
      if (!agentIds.includes(agentId)) {
        throw new Error(`Agent not found: ${agentId}`);
      }
      return { agent: { id: agentId } };
    },
  };
}

describe("run wait policy", () => {
  it("waits by default and stops waiting on --no-wait or a legacy alias", () => {
    expect(waitsForFinish({})).toBe(true);
    expect(waitsForFinish({ wait: false })).toBe(false);
    expect(waitsForFinish({ background: true })).toBe(false);
    expect(waitsForFinish({ detach: true })).toBe(false);
  });
});

describe("managed agent caller context", () => {
  it("uses a trimmed PASEO_AGENT_ID when the target daemon runs that agent", async () => {
    await expect(
      resolveRunCallerAgentId(daemonWithAgents("parent-agent"), {
        PASEO_AGENT_ID: "  parent-agent  ",
      }),
    ).resolves.toBe("parent-agent");
  });

  it("runs without a caller when PASEO_AGENT_ID belongs to another daemon", async () => {
    await expect(
      resolveRunCallerAgentId(daemonWithAgents("other-agent"), {
        PASEO_AGENT_ID: "parent-agent",
      }),
    ).resolves.toBeUndefined();
  });

  it.each(["DAEMON_CONNECTION_LOST", "DAEMON_REQUEST_TIMEOUT"] as const)(
    "preserves %s instead of dropping the caller",
    async (code) => {
      const disconnectedDaemon = {
        async fetchAgent(): Promise<never> {
          throw new DaemonConnectionError("Caller lookup transport failed", code);
        },
      };

      await expect(
        resolveRunCallerAgentId(disconnectedDaemon, { PASEO_AGENT_ID: "parent-agent" }),
      ).rejects.toBeInstanceOf(DaemonConnectionError);
    },
  );

  it("omits blank caller ids", async () => {
    await expect(
      resolveRunCallerAgentId(daemonWithAgents(), { PASEO_AGENT_ID: "   " }),
    ).resolves.toBeUndefined();
  });
});

describe("existing run workspace resolution", () => {
  it("queries the daemon for an exact workspace id and uses its directory", async () => {
    const fetchWorkspaces = vi.fn().mockResolvedValue({
      entries: [{ id: "workspace-2", workspaceDirectory: "/workspace/two" }],
      pageInfo: { nextCursor: null },
    });

    await expect(resolveExistingRunWorkspace({ fetchWorkspaces }, "workspace-2")).resolves.toEqual({
      id: "workspace-2",
      cwd: "/workspace/two",
    });
    expect(fetchWorkspaces).toHaveBeenCalledWith({
      filter: { query: "workspace-2" },
      page: { limit: 200 },
    });
  });

  it("rejects a workspace id absent from daemon state", async () => {
    const fetchWorkspaces = vi.fn().mockResolvedValue({
      entries: [],
      pageInfo: { nextCursor: null },
    });

    await expect(resolveExistingRunWorkspace({ fetchWorkspaces }, "missing")).rejects.toMatchObject(
      {
        code: "WORKSPACE_NOT_FOUND",
        message: "Workspace not found: missing",
      },
    );
  });
});

// validateRunOptions runs before the CLI ever connects to a daemon, so these
// invalid combinations reject without one running.
describe("runRunCommand option validation", () => {
  const originalWorkspaceId = process.env.PASEO_WORKSPACE_ID;

  beforeEach(() => {
    delete process.env.PASEO_WORKSPACE_ID;
  });

  afterEach(() => {
    if (originalWorkspaceId === undefined) {
      delete process.env.PASEO_WORKSPACE_ID;
    } else {
      process.env.PASEO_WORKSPACE_ID = originalWorkspaceId;
    }
  });

  async function expectInvalidOptions(
    options: Omit<AgentRunOptions, "daemonTarget">,
    messageMatch: RegExp,
  ) {
    await expect(
      runRunCommand("do something", { ...options, daemonTarget }, {} as never),
    ).rejects.toMatchObject({
      code: "INVALID_OPTIONS",
      message: expect.stringMatching(messageMatch),
    });
  }

  it("rejects --new-workspace combined with --workspace", async () => {
    await expectInvalidOptions(
      { newWorkspace: "worktree", workspace: "ws-1" },
      /--new-workspace and --workspace cannot be combined/,
    );
  });

  it("allows explicit worktree workspace creation through validation", async () => {
    // Explicit workspace creation with no --workspace
    // must clear validation. It still fails later (provider resolution), which
    // is enough to prove the new guard did not reject it.
    await expect(
      runRunCommand(
        "do something",
        { newWorkspace: "worktree", provider: undefined, daemonTarget },
        {} as never,
      ),
    ).rejects.not.toMatchObject({ code: "INVALID_OPTIONS" });
  });

  it("rejects unknown new workspace kinds", async () => {
    await expectInvalidOptions({ newWorkspace: "container" }, /Unsupported new workspace kind/);
  });

  it("rejects two workspace creation flags", async () => {
    await expectInvalidOptions(
      { newWorkspace: "local", worktree: "legacy-slug" },
      /--new-workspace and --worktree cannot be combined/,
    );
  });

  it("rejects an unknown worktree creation mode before connecting", async () => {
    await expectInvalidOptions(
      { newWorkspace: "worktree", worktreeMode: "container" },
      /Unsupported worktree mode/,
    );
  });
});

describe("runAgent workspace rollback on agent create failure", () => {
  const originalWorkspaceId = process.env.PASEO_WORKSPACE_ID;
  const originalAgentId = process.env.PASEO_AGENT_ID;

  beforeEach(() => {
    delete process.env.PASEO_WORKSPACE_ID;
    delete process.env.PASEO_AGENT_ID;
  });

  afterEach(() => {
    if (originalWorkspaceId === undefined) {
      delete process.env.PASEO_WORKSPACE_ID;
    } else {
      process.env.PASEO_WORKSPACE_ID = originalWorkspaceId;
    }
    if (originalAgentId === undefined) {
      delete process.env.PASEO_AGENT_ID;
    } else {
      process.env.PASEO_AGENT_ID = originalAgentId;
    }
  });

  function createStubRunClient(overrides: Partial<RunCommandClient> = {}) {
    const client = {
      getDaemonConfig: vi.fn().mockResolvedValue({ config: {} }),
      fetchAgent: vi.fn(),
      fetchWorkspaces: vi.fn().mockResolvedValue({
        entries: [{ id: "wks-existing", workspaceDirectory: "/workspace/existing" }],
        pageInfo: { nextCursor: null },
      }),
      createWorkspace: vi.fn().mockResolvedValue({
        workspace: {
          id: "wks-created",
          name: "lgllm",
          workspaceDirectory: "/workspace/lgllm",
          gitRuntime: { currentBranch: "master" },
        },
        error: null,
      }),
      archiveWorkspace: vi.fn().mockResolvedValue({
        workspaceId: "wks-created",
        archivedAt: "2026-11-27T12:16:12.000Z",
        error: null,
      }),
      createAgent: vi.fn().mockRejectedValue(new Error("Authentication required")),
      sendMessage: vi.fn(),
      waitForFinish: vi.fn(),
      fetchAgentTimeline: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
      ...overrides,
    };
    return client as unknown as RunCommandClient & typeof client;
  }

  it("archives a newly minted workspace when createAgent fails", async () => {
    const client = createStubRunClient();

    await expect(
      runAgent(
        "do something",
        { provider: "antigravity", cwd: "/workspace/lgllm", daemonTarget },
        async () => client,
      ),
    ).rejects.toMatchObject({
      code: "AGENT_CREATE_FAILED",
      message: "Failed to create agent: Authentication required",
    });

    expect(client.createWorkspace).toHaveBeenCalledTimes(1);
    expect(client.archiveWorkspace).toHaveBeenCalledWith("wks-created");
    expect(client.close).toHaveBeenCalledTimes(1);
  });

  it("archives a newly minted workspace when createAgent fails with --output-schema", async () => {
    const client = createStubRunClient();

    await expect(
      runAgent(
        "do something",
        {
          provider: "antigravity",
          cwd: "/workspace/lgllm",
          outputSchema: JSON.stringify({
            type: "object",
            properties: { ok: { type: "boolean" } },
            required: ["ok"],
          }),
          daemonTarget,
        },
        async () => client,
      ),
    ).rejects.toMatchObject({
      code: "AGENT_CREATE_FAILED",
      message: "Failed to create agent: Authentication required",
    });

    expect(client.archiveWorkspace).toHaveBeenCalledWith("wks-created");
    expect(client.close).toHaveBeenCalledTimes(1);
  });

  it("does not archive an existing --workspace when createAgent fails", async () => {
    const client = createStubRunClient();

    await expect(
      runAgent(
        "do something",
        { provider: "antigravity", workspace: "wks-existing", daemonTarget },
        async () => client,
      ),
    ).rejects.toMatchObject({
      code: "AGENT_CREATE_FAILED",
    });

    expect(client.createWorkspace).not.toHaveBeenCalled();
    expect(client.archiveWorkspace).not.toHaveBeenCalled();
  });

  it("does not archive an existing PASEO_WORKSPACE_ID when createAgent fails", async () => {
    process.env.PASEO_WORKSPACE_ID = "wks-existing";
    const client = createStubRunClient();

    await expect(
      runAgent("do something", { provider: "antigravity", daemonTarget }, async () => client),
    ).rejects.toMatchObject({
      code: "AGENT_CREATE_FAILED",
    });

    expect(client.createWorkspace).not.toHaveBeenCalled();
    expect(client.archiveWorkspace).not.toHaveBeenCalled();
  });

  it("does not archive a newly minted workspace when createAgent succeeds and waitForFinish fails", async () => {
    const client = createStubRunClient({
      createAgent: vi.fn().mockResolvedValue({
        id: "agent-1",
        provider: "antigravity",
        cwd: "/workspace/lgllm",
        title: null,
        status: "running",
      }),
      waitForFinish: vi.fn().mockRejectedValue(new Error("Connection lost")),
    });

    await expect(
      runAgent(
        "do something",
        { provider: "antigravity", cwd: "/workspace/lgllm", daemonTarget },
        async () => client,
      ),
    ).rejects.toMatchObject({
      code: "AGENT_CREATE_FAILED",
      message: "Failed to create agent: Connection lost",
    });

    expect(client.archiveWorkspace).not.toHaveBeenCalled();
  });

  it("preserves the original createAgent error if archiving the workspace fails", async () => {
    const client = createStubRunClient({
      archiveWorkspace: vi.fn().mockRejectedValue(new Error("Socket closed")),
    });

    await expect(
      runAgent(
        "do something",
        { provider: "antigravity", cwd: "/workspace/lgllm", daemonTarget },
        async () => client,
      ),
    ).rejects.toMatchObject({
      code: "AGENT_CREATE_FAILED",
      message: "Failed to create agent: Authentication required",
    });

    expect(client.archiveWorkspace).toHaveBeenCalledWith("wks-created");
    expect(client.close).toHaveBeenCalledTimes(1);
  });
});

describe("resolveRunModelConfig", () => {
  const hostDefault = {
    provider: "antigravity",
    model: "gemini-4-neon",
    thinkingOptionId: "high",
    modeId: "auto",
  };

  it("uses the host default model, thinking, and mode when --provider is omitted", () => {
    expect(resolveRunModelConfig({}, hostDefault)).toEqual({
      provider: "antigravity",
      model: "gemini-4-neon",
      thinkingOptionId: "high",
      modeId: "auto",
    });
  });

  it("lets explicit --model, --thinking, and --mode override the host default", () => {
    expect(
      resolveRunModelConfig(
        { model: "gemini-4-carbon", thinking: "low", mode: "plan" },
        hostDefault,
      ),
    ).toEqual({
      provider: "antigravity",
      model: "gemini-4-carbon",
      thinkingOptionId: "low",
      modeId: "plan",
    });
  });

  it("does not leak host default fields when --provider is explicit", () => {
    expect(resolveRunModelConfig({ provider: "claude" }, hostDefault)).toEqual({
      provider: "claude",
      model: undefined,
      thinkingOptionId: undefined,
      modeId: undefined,
    });
  });

  it("fails with MISSING_PROVIDER when neither --provider nor host default is set", () => {
    expect(() => resolveRunModelConfig({}, undefined)).toThrow(
      expect.objectContaining({ code: "MISSING_PROVIDER" }),
    );
  });
});
