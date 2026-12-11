import { describe, expect, it } from "vitest";
import {
  fastValidateStoredAgent,
  fastValidateStoredDirectoryCheckpoint,
  fastValidateStoredProject,
  fastValidateStoredTimeline,
  fastValidateStoredWorkspace,
} from "./fast-validate";

const ISO = "2026-12-07T00:00:00.000Z";

function makeValidTimeline() {
  return {
    agentId: "agent-1",
    hasOlder: true,
    range: { epoch: "ep-1", startSeq: 1, endSeq: 10 },
    unsettledTurn: { turnId: "turn-1", startedAt: ISO },
    items: [
      {
        id: "u1",
        timelineCursor: { epoch: "ep-1", seq: 1 },
        turnId: "turn-1",
        timestamp: ISO,
        kind: "user_message",
        clientMessageId: "cm-1",
        messageId: "m-1",
        text: "hello",
      },
      {
        id: "t1",
        timestamp: ISO,
        kind: "thought",
        text: "thinking",
        status: "ready",
      },
      {
        id: "tc1",
        timestamp: ISO,
        kind: "tool_call",
        provider: "claude",
        item: {
          type: "tool_call",
          callId: "c1",
          name: "Bash",
          status: "completed",
          error: null,
          detail: { type: "shell", command: "ls", exitCode: 0 },
        },
      },
      {
        id: "a1",
        timestamp: ISO,
        kind: "assistant_message",
        messageId: "m-2",
        turnMetrics: [{ label: "Duration", value: "2s", tone: "ok" }],
        text: "done",
      },
    ],
  };
}

function makeValidWorkspace() {
  return {
    id: "wks-1",
    createdAt: ISO,
    lastUserMessageAt: ISO,
    projectId: "proj-1",
    projectDisplayName: "App",
    projectCustomName: null,
    projectCustomIconRevision: null,
    projectRootPath: "/repo",
    workspaceDirectory: "/repo",
    projectKind: "git",
    workspaceKind: "local_checkout",
    background: false,
    name: "main",
    title: "Main",
    pinnedAt: null,
    snoozedUntil: null,
    changeRequestSnooze: null,
    scheduleSnooze: null,
    metadata: {},
    status: "done",
    statusEnteredAt: ISO,
    activityAt: null,
    archivingAt: null,
    diffStat: { additions: 5, deletions: 2 },
    scripts: [
      {
        scriptName: "dev",
        type: "service",
        hostname: "localhost",
        port: 3000,
        proxyUrl: null,
        lifecycle: "running",
        health: "healthy",
        exitCode: null,
        terminalId: "term-1",
      },
    ],
    gitRuntime: {
      currentBranch: "main",
      remoteUrl: null,
      isPaseoOwnedWorktree: false,
      isDirty: false,
      aheadBehind: { ahead: 0, behind: 0 },
    },
    githubRuntime: {
      featuresEnabled: false,
      pullRequest: null,
      error: null,
    },
  };
}

function makeValidAgent() {
  return {
    lastActivityAt: ISO,
    turn: { phase: "idle" },
    snapshot: {
      id: "agent-1",
      provider: "claude",
      cwd: "/repo",
      workspaceId: "wks-1",
      model: "claude-sonnet-4-6",
      createdAt: ISO,
      updatedAt: ISO,
      lastUserMessageAt: ISO,
      status: "idle",
      currentModeId: "default",
      availableModes: [],
      pendingPermissions: [],
      persistence: null,
      title: "Chat",
      labels: {},
      metadata: {},
      capabilities: {
        supportsStreaming: true,
        supportsSessionPersistence: true,
        supportsDynamicModes: true,
        supportsMcpServers: true,
        supportsReasoningStream: true,
        supportsToolInvocations: true,
      },
    },
    projectPlacement: {
      projectKey: "repo",
      projectName: "Repo",
      workspaceName: "main",
      checkout: {
        cwd: "/repo",
        isGit: true,
        currentBranch: "main",
        remoteUrl: null,
        worktreeRoot: "/repo",
        isPaseoOwnedWorktree: false,
        mainRepoRoot: null,
      },
    },
  };
}

describe("fast-validate", () => {
  it("accepts standard stored timelines and rejects unknown shapes for Zod fallback", () => {
    expect(fastValidateStoredTimeline(makeValidTimeline())).toBe(true);

    const unknownKey = { ...makeValidTimeline(), extra: 1 };
    expect(fastValidateStoredTimeline(unknownKey)).toBe(false);

    const badFailedTool = makeValidTimeline();
    badFailedTool.items[2] = {
      id: "tc2",
      timestamp: ISO,
      kind: "tool_call",
      provider: "claude",
      item: {
        type: "tool_call",
        callId: "c2",
        name: "Bash",
        status: "failed",
        error: null,
        detail: { type: "shell", command: "false", exitCode: 1 },
      },
    };
    expect(fastValidateStoredTimeline(badFailedTool)).toBe(false);

    const rareKind = makeValidTimeline();
    rareKind.items.push({ id: "n1", timestamp: ISO, kind: "notification" } as never);
    expect(fastValidateStoredTimeline(rareKind)).toBe(false);
  });

  it("accepts standard workspaces and falls back when pullRequest or unknown keys appear", () => {
    expect(fastValidateStoredWorkspace(makeValidWorkspace())).toBe(true);
    expect(fastValidateStoredWorkspace({ ...makeValidWorkspace(), githubRuntime: null })).toBe(
      true,
    );
    expect(
      fastValidateStoredWorkspace({
        ...makeValidWorkspace(),
        githubRuntime: { featuresEnabled: true, pullRequest: { number: 1 }, error: null },
      }),
    ).toBe(false);
    expect(fastValidateStoredWorkspace({ ...makeValidWorkspace(), status: "bogus" })).toBe(false);
  });

  it("accepts standard projects and rejects unknown project kinds", () => {
    const project = {
      projectId: "p1",
      projectDisplayName: "Repo",
      projectCustomName: null,
      projectCustomIconRevision: null,
      projectRootPath: "/repo",
      projectKind: "git",
    };
    expect(fastValidateStoredProject(project)).toBe(true);
    expect(fastValidateStoredProject({ ...project, projectKind: "svn" })).toBe(false);
  });

  it("accepts standard agents and falls back on non-empty modes or permissions", () => {
    expect(fastValidateStoredAgent(makeValidAgent())).toBe(true);
    expect(
      fastValidateStoredAgent({
        ...makeValidAgent(),
        turn: { phase: "open", turnId: "t1", startedAt: ISO },
      }),
    ).toBe(true);
    const withModes = makeValidAgent();
    withModes.snapshot.availableModes = [{ id: "plan" } as never];
    expect(fastValidateStoredAgent(withModes)).toBe(false);
  });

  it("validates directory checkpoints against the expected schema version", () => {
    const checkpoint = {
      version: 3,
      cursors: {
        projects: { generation: "g1", afterSeq: 0 },
        workspaces: { generation: "g1", afterSeq: 12 },
        agents: { generation: "g1", afterSeq: 40 },
      },
    };
    expect(fastValidateStoredDirectoryCheckpoint(checkpoint, 3)).toBe(true);
    expect(fastValidateStoredDirectoryCheckpoint(checkpoint, 4)).toBe(false);
    expect(
      fastValidateStoredDirectoryCheckpoint(
        {
          version: 3,
          cursors: { projects: { generation: "g1", afterSeq: -1 } },
        },
        3,
      ),
    ).toBe(false);
  });
});
