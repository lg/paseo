import { QueryClient } from "@tanstack/react-query";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearWorkspaceArchivePending } from "@/contexts/session-workspace-upserts";
import { queryClient } from "@/data/query-client";
import { allAgentHistoryQueryKey } from "@/hooks/agent-history-query-key";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useSessionStore, type WorkspaceDescriptor } from "@/stores/session-store";
import { seedSessionHosts } from "@/test/seed-session";
import {
  archivedDayKey,
  archivedDayLabel,
  archivedWorkspacesFromHistory,
  markWorkspaceArchivedInHistoryCache,
  removeWorkspaceFromHistoryCache,
} from "@/workspace/archived-workspaces";
import { archiveWorkspaceOptimistically } from "@/workspace/workspace-archive";

const SERVER_ID = "archived-workspaces-test";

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
    projectPlacement: {
      projectKey: "project-1",
      projectName: "Project",
      workspaceName: input.workspaceName ?? input.workspaceId,
      checkout: {
        cwd: `/repo/project/${input.workspaceId}`,
        isGit: true,
        currentBranch: `branch-${input.workspaceId}`,
        remoteUrl: null,
        worktreeRoot: `/repo/project/${input.workspaceId}`,
        isPaseoOwnedWorktree: true,
        mainRepoRoot: "/repo/project",
      },
    },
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

describe("markWorkspaceArchivedInHistoryCache", () => {
  it("marks only that workspace's unarchived agents", () => {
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

    markWorkspaceArchivedInHistoryCache(client, {
      serverId: SERVER_ID,
      workspaceId: "w1",
      archivedAt,
    });

    const agents = client.getQueryData<{ pages: { agents: AggregatedAgent[] }[] }>(key)?.pages[0]
      ?.agents;
    expect(agents?.map((entry) => entry.archivedAt)).toEqual([archivedAt, new Date(earlier), null]);
  });
});

describe("removeWorkspaceFromHistoryCache", () => {
  it("drops only that workspace's agents", () => {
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

    removeWorkspaceFromHistoryCache(client, { serverId: SERVER_ID, workspaceId: "w1" });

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
    };
  }

  beforeEach(() => {
    seedSessionHosts([SERVER_ID]);
    useSessionStore.getState().initializeSession(SERVER_ID, {} as DaemonClient);
    getHostRuntimeStore().acceptWorkspaceSnapshots(SERVER_ID, [workspace()]);
    queryClient.setQueryData(historyKey, {
      pages: [{ agents: [agent({ id: "a1", workspaceId: "w1" })] }],
    });
  });

  afterEach(() => {
    clearWorkspaceArchivePending({ serverId: SERVER_ID, workspaceId: "w1" });
    seedSessionHosts([]);
    useSessionStore.setState((state) => ({ ...state, sessions: {} }));
    queryClient.clear();
  });

  it("shows it as archived in History as soon as it leaves the sidebar", async () => {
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

    release();
    await archive;

    expect(queryClient.getQueryState(historyKey)?.isInvalidated).toBe(true);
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
