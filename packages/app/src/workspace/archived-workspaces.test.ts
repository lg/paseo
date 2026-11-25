import { QueryClient } from "@tanstack/react-query";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { ProjectPlacementPayload } from "@getpaseo/protocol/messages";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearWorkspaceArchivePending } from "@/contexts/session-workspace-upserts";
import { queryClient } from "@/data/query-client";
import { allAgentHistoryQueryKey } from "@/hooks/agent-history-query-key";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { type Agent, useSessionStore, type WorkspaceDescriptor } from "@/stores/session-store";
import { seedSessionHosts } from "@/test/seed-session";
import {
  type ArchivedWorkspaceList,
  type ArchivedWorkspaceListClient,
  archivedDayKey,
  archivedDayLabel,
  archivedWorkspaceFromPayload,
  archivedWorkspacesFromHistory,
  archivedWorkspacesQueryKey,
  fetchArchivedWorkspaces,
  markWorkspaceArchivedInCaches,
  removeWorkspaceFromArchivedCaches,
} from "@/workspace/archived-workspaces";
import { archiveWorkspaceOptimistically } from "@/workspace/workspace-archive";

const SERVER_ID = "archived-workspaces-test";

function placement(
  workspaceId: string,
  workspaceName: string = workspaceId,
): ProjectPlacementPayload {
  return {
    projectKey: "project-1",
    projectName: "Project",
    workspaceName,
    checkout: {
      cwd: `/repo/project/${workspaceId}`,
      isGit: true,
      currentBranch: `branch-${workspaceId}`,
      remoteUrl: null,
      worktreeRoot: `/repo/project/${workspaceId}`,
      isPaseoOwnedWorktree: true,
      mainRepoRoot: "/repo/project",
    },
  };
}

function agent(input: {
  id: string;
  workspaceId: string;
  archivedAt?: string | null;
  workspaceName?: string;
}): AggregatedAgent {
  return {
    id: input.id,
    serverId: SERVER_ID,
    serverLabel: SERVER_ID,
    workspaceId: input.workspaceId,
    archivedAt: input.archivedAt ? new Date(input.archivedAt) : null,
    projectPlacement: placement(input.workspaceId, input.workspaceName),
  } as AggregatedAgent;
}

function keys(agents: AggregatedAgent[], listed: string[] = []): string[] {
  return archivedWorkspacesFromHistory(agents, new Set(listed)).map((entry) => entry.workspaceId);
}

describe("archivedWorkspacesFromHistory", () => {
  it("lists each workspace once, ordered by its latest archived agent", () => {
    const agents = [
      agent({ id: "a1", workspaceId: "w1", archivedAt: "2026-10-01T10:00:00Z" }),
      agent({ id: "a2", workspaceId: "w2", archivedAt: "2026-10-02T10:00:00Z" }),
      agent({ id: "a3", workspaceId: "w1", archivedAt: "2026-10-03T10:00:00Z" }),
      agent({ id: "a4", workspaceId: "w3", archivedAt: null }),
    ];

    expect(keys(agents)).toEqual(["w1", "w2"]);
    expect(archivedWorkspacesFromHistory(agents, new Set())[0]).toMatchObject({
      key: `${SERVER_ID}:w1`,
      agentId: "a3",
      name: "w1",
      branch: "branch-w1",
      projectId: "project-1",
      projectName: "Project",
      iconWorkingDir: "/repo/project",
      archivedAt: new Date("2026-10-03T10:00:00Z"),
    });
  });

  it("names a workspace after its branch when History only has the project name", () => {
    const agents = [
      agent({
        id: "a1",
        workspaceId: "w1",
        archivedAt: "2026-10-01T10:00:00Z",
        workspaceName: "Project",
      }),
    ];

    expect(archivedWorkspacesFromHistory(agents, new Set())[0]?.name).toBe("branch-w1");
  });

  it("skips workspaces that are still listed and keeps every other one", () => {
    const agents = Array.from({ length: 14 }, (_, index) =>
      agent({
        id: `a${index}`,
        workspaceId: `w${index}`,
        archivedAt: new Date(Date.UTC(2026, 9, 1, index)).toISOString(),
      }),
    );

    const listed = keys(agents, [`${SERVER_ID}:w13`]);
    expect(listed).toHaveLength(13);
    expect(listed[0]).toBe("w12");
    expect(listed.at(-1)).toBe("w0");
  });
});

function listRow(workspaceId: string, archivedAt: string) {
  return archivedWorkspaceFromPayload(SERVER_ID, {
    workspaceId,
    archivedAt,
    agentId: `agent-${workspaceId}`,
    placement: placement(workspaceId),
  });
}

describe("fetchArchivedWorkspaces", () => {
  function host(
    serverId: string,
    page: Awaited<ReturnType<ArchivedWorkspaceListClient["listArchivedWorkspaces"]>> | Error,
  ) {
    const listArchivedWorkspaces = vi.fn(async () => {
      if (page instanceof Error) throw page;
      return page;
    });
    return { serverId, client: { listArchivedWorkspaces }, listArchivedWorkspaces };
  }

  it("merges each host's newest archives, newest first, and leaves out a host that fails", async () => {
    const a = host("a", {
      workspaces: [
        {
          workspaceId: "a2",
          archivedAt: "2026-10-03T10:00:00Z",
          agentId: "x",
          placement: placement("a2"),
        },
        {
          workspaceId: "a1",
          archivedAt: "2026-10-01T10:00:00Z",
          agentId: "y",
          placement: placement("a1"),
        },
      ],
      hasMore: true,
    });
    const b = host("b", {
      workspaces: [
        {
          workspaceId: "b1",
          archivedAt: "2026-10-02T10:00:00Z",
          agentId: "z",
          placement: placement("b1"),
        },
      ],
      hasMore: false,
    });
    const broken = host("broken", new Error("offline"));

    const list = await fetchArchivedWorkspaces({ hosts: [a, b, broken], limit: 2 });

    expect(a.listArchivedWorkspaces).toHaveBeenCalledWith(2);
    expect(list.workspaces.map((workspace) => workspace.key)).toEqual(["a:a2", "b:b1", "a:a1"]);
    expect(list.workspaces[0]).toMatchObject({ agentId: "x", name: "a2", branch: "branch-a2" });
    expect(list.hasMore).toBe(true);
  });

  it("fails when every host fails", async () => {
    await expect(
      fetchArchivedWorkspaces({ hosts: [host("a", new Error("offline"))], limit: 2 }),
    ).rejects.toThrow();
  });
});

describe("markWorkspaceArchivedInCaches", () => {
  it("puts the workspace at the top of the archived list", () => {
    const client = new QueryClient();
    const key = archivedWorkspacesQueryKey([SERVER_ID], 100);
    client.setQueryData<ArchivedWorkspaceList>(key, {
      workspaces: [listRow("w0", "2026-10-01T10:00:00Z")],
      hasMore: false,
    });
    const archivedAt = new Date("2026-10-10T10:00:00Z");

    markWorkspaceArchivedInCaches(client, {
      serverId: SERVER_ID,
      workspaceId: "w1",
      archivedAt,
      placement: placement("w1"),
      agentId: "a1",
    });

    const list = client.getQueryData<ArchivedWorkspaceList>(key);
    expect(list?.workspaces.map((workspace) => [workspace.key, workspace.agentId])).toEqual([
      [`${SERVER_ID}:w1`, "a1"],
      [`${SERVER_ID}:w0`, "agent-w0"],
    ]);
  });

  it("leaves another host's per-host archived list untouched", () => {
    const client = new QueryClient();
    const ownKey = archivedWorkspacesQueryKey([SERVER_ID], 100);
    const otherKey = archivedWorkspacesQueryKey(["other-host"], 100);
    const combinedKey = archivedWorkspacesQueryKey([SERVER_ID, "other-host"], 100);
    client.setQueryData<ArchivedWorkspaceList>(ownKey, { workspaces: [], hasMore: false });
    client.setQueryData<ArchivedWorkspaceList>(otherKey, { workspaces: [], hasMore: false });
    client.setQueryData<ArchivedWorkspaceList>(combinedKey, { workspaces: [], hasMore: false });

    markWorkspaceArchivedInCaches(client, {
      serverId: SERVER_ID,
      workspaceId: "w1",
      archivedAt: new Date("2026-10-10T10:00:00Z"),
      placement: placement("w1"),
      agentId: "a1",
    });

    expect(client.getQueryData<ArchivedWorkspaceList>(ownKey)?.workspaces).toHaveLength(1);
    expect(client.getQueryData<ArchivedWorkspaceList>(otherKey)?.workspaces).toHaveLength(0);
    expect(client.getQueryData<ArchivedWorkspaceList>(combinedKey)?.workspaces).toHaveLength(1);
  });

  it("marks only that workspace's unarchived agents in History", () => {
    const client = new QueryClient();
    const key = [...allAgentHistoryQueryKey([SERVER_ID]), ""];
    const earlier = "2026-10-01T10:00:00Z";
    client.setQueryData(key, {
      pages: [
        {
          agents: [
            agent({ id: "a1", workspaceId: "w1" }),
            agent({ id: "a2", workspaceId: "w1", archivedAt: earlier }),
            agent({ id: "a3", workspaceId: "w2" }),
          ],
        },
      ],
    });
    const archivedAt = new Date("2026-10-10T10:00:00Z");

    markWorkspaceArchivedInCaches(client, {
      serverId: SERVER_ID,
      workspaceId: "w1",
      archivedAt,
      placement: null,
      agentId: null,
    });

    const agents = client.getQueryData<{ pages: { agents: AggregatedAgent[] }[] }>(key)?.pages[0]
      ?.agents;
    expect(agents?.map((entry) => entry.archivedAt)).toEqual([archivedAt, new Date(earlier), null]);
  });
});

describe("removeWorkspaceFromArchivedCaches", () => {
  it("drops only that workspace's row from the archived list", () => {
    const client = new QueryClient();
    const key = archivedWorkspacesQueryKey([SERVER_ID], 100);
    client.setQueryData<ArchivedWorkspaceList>(key, {
      workspaces: [listRow("w1", "2026-10-02T10:00:00Z"), listRow("w2", "2026-10-01T10:00:00Z")],
      hasMore: false,
    });

    removeWorkspaceFromArchivedCaches(client, { serverId: SERVER_ID, workspaceId: "w1" });

    const list = client.getQueryData<ArchivedWorkspaceList>(key);
    expect(list?.workspaces.map((workspace) => workspace.workspaceId)).toEqual(["w2"]);
  });

  it("drops only that workspace's agents from History", () => {
    const client = new QueryClient();
    const key = [...allAgentHistoryQueryKey([SERVER_ID]), ""];
    const archivedAt = "2026-10-01T10:00:00Z";
    client.setQueryData(key, {
      pages: [
        {
          agents: [
            agent({ id: "a1", workspaceId: "w1", archivedAt }),
            agent({ id: "a2", workspaceId: "w2", archivedAt }),
            agent({ id: "a3", workspaceId: "w1", archivedAt }),
          ],
        },
      ],
    });

    removeWorkspaceFromArchivedCaches(client, { serverId: SERVER_ID, workspaceId: "w1" });

    const agents = client.getQueryData<{ pages: { agents: AggregatedAgent[] }[] }>(key)?.pages[0]
      ?.agents;
    expect(agents?.map((entry) => entry.id)).toEqual(["a2"]);
  });
});

describe("archiving a workspace", () => {
  const historyKey = [...allAgentHistoryQueryKey([SERVER_ID]), ""];

  function workspace(): WorkspaceDescriptor {
    return {
      id: "w1",
      projectId: "project-1",
      projectDisplayName: "Project",
      projectRootPath: "/repo/project",
      workspaceDirectory: "/repo/project/w1",
      projectKind: "git",
      workspaceKind: "worktree",
      name: "w1",
      status: "done",
      archivingAt: null,
      statusEnteredAt: null,
      createdAt: null,
      lastUserMessageAt: null,
      diffStat: null,
      scripts: [],
      project: placement("w1"),
    };
  }

  function sessionAgent(id: string, workspaceId: string, updatedAt: string): Agent {
    return {
      id,
      workspaceId,
      updatedAt: new Date(updatedAt),
      status: "idle",
      turn: { phase: "closed" },
      pendingPermissions: [],
    } as unknown as Agent;
  }

  const listKey = archivedWorkspacesQueryKey([SERVER_ID], 100);

  beforeEach(() => {
    seedSessionHosts([SERVER_ID]);
    useSessionStore.getState().initializeSession(SERVER_ID, {} as DaemonClient);
    getHostRuntimeStore().acceptWorkspaceSnapshots(SERVER_ID, [workspace()]);
    useSessionStore
      .getState()
      .setAgents(
        SERVER_ID,
        new Map(
          [
            sessionAgent("older", "w1", "2026-10-01T10:00:00Z"),
            sessionAgent("latest", "w1", "2026-10-02T10:00:00Z"),
            sessionAgent("elsewhere", "w2", "2026-10-03T10:00:00Z"),
          ].map((entry) => [entry.id, entry]),
        ),
      );
    queryClient.setQueryData(historyKey, {
      pages: [{ agents: [agent({ id: "a1", workspaceId: "w1" })] }],
    });
    queryClient.setQueryData<ArchivedWorkspaceList>(listKey, { workspaces: [], hasMore: false });
  });

  afterEach(() => {
    clearWorkspaceArchivePending({ serverId: SERVER_ID, workspaceId: "w1" });
    seedSessionHosts([]);
    useSessionStore.setState((state) => ({ ...state, sessions: {} }));
    queryClient.clear();
  });

  it("shows it as archived as soon as it leaves the sidebar", async () => {
    let release: () => void = () => {};
    const archiveWorkspace = vi.fn(
      () =>
        new Promise<{ error: string | null }>((resolve) => {
          release = () => resolve({ error: null });
        }),
    );

    const archive = archiveWorkspaceOptimistically({
      client: { archiveWorkspace },
      workspace: { serverId: SERVER_ID, workspaceId: "w1" },
    });

    const agents =
      queryClient.getQueryData<{ pages: { agents: AggregatedAgent[] }[] }>(historyKey)?.pages[0]
        ?.agents ?? [];
    expect(keys(agents)).toEqual(["w1"]);
    expect(queryClient.getQueryState(historyKey)?.isInvalidated).toBe(false);
    const list = queryClient.getQueryData<ArchivedWorkspaceList>(listKey);
    expect(list?.workspaces.map((entry) => [entry.workspaceId, entry.agentId])).toEqual([
      ["w1", "latest"],
    ]);
    expect(queryClient.getQueryState(listKey)?.isInvalidated).toBe(false);

    release();
    await archive;

    expect(queryClient.getQueryState(historyKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(listKey)?.isInvalidated).toBe(true);
  });
});

describe("archivedDayLabel", () => {
  const now = new Date(2026, 9, 10, 9, 0);

  it("names today and yesterday, then each day before them by its date", () => {
    const date = (day: number) =>
      new Date(2026, 9, day).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    expect(archivedDayLabel(new Date(2026, 9, 10, 0, 5), now)).toBe("Today");
    expect(archivedDayLabel(new Date(2026, 9, 9, 23, 59), now)).toBe("Yesterday");
    expect(archivedDayLabel(new Date(2026, 9, 8, 23, 59), now)).toBe(date(8));
    expect(archivedDayLabel(new Date(2026, 9, 3, 12, 0), now)).toBe(date(3));
    expect(archivedDayLabel(new Date(2025, 11, 31, 12, 0), now)).toContain("2025");
  });

  it("uses the names it is given for today and yesterday", () => {
    const names = { today: "Hoy", yesterday: "Ayer" };
    expect(archivedDayLabel(new Date(2026, 9, 10, 8, 0), now, names)).toBe("Hoy");
    expect(archivedDayLabel(new Date(2026, 9, 9, 8, 0), now, names)).toBe("Ayer");
  });

  it("splits days at local midnight", () => {
    expect(archivedDayKey(new Date(2026, 9, 9, 23, 59))).not.toBe(
      archivedDayKey(new Date(2026, 9, 10, 0, 0)),
    );
  });
});
