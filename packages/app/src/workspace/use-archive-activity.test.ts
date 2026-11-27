/** @vitest-environment jsdom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ArchivedWorkspacePayload,
  ProjectPlacementPayload,
} from "@getpaseo/protocol/messages";
import { archivedDayKey, archivedWorkspacesQueryKey } from "@/workspace/archived-workspaces";
import {
  ARCHIVE_ACTIVITY_LIMIT_STAGES,
  nextArchiveActivityLimit,
  useArchiveActivity,
} from "@/workspace/use-archive-activity";

const { hosts } = vi.hoisted(() => ({
  hosts: {
    current: [] as { serverId: string; list?: boolean; status?: string }[],
    byServerId: new Map<string, ReturnType<typeof vi.fn>>(),
  },
}));

vi.mock("@/runtime/host-runtime", () => ({
  useHosts: () => hosts.current.map(({ serverId }) => ({ serverId })),
  useHostRuntimeConnectionStatuses: (serverIds: string[]) =>
    new Map(
      serverIds.map((serverId) => [
        serverId,
        hosts.current.find((host) => host.serverId === serverId)?.status ?? "online",
      ]),
    ),
  getHostRuntimeStore: () => ({
    getClient: (serverId: string) => ({
      listArchivedWorkspaces: hosts.byServerId.get(serverId) ?? vi.fn(),
    }),
  }),
}));

vi.mock("@/runtime/host-features", () => ({
  useHostFeatureMap: (serverIds: string[]) =>
    new Map(
      serverIds.map((serverId) => [
        serverId,
        hosts.current.find((host) => host.serverId === serverId)?.list,
      ]),
    ),
}));

function placement(workspaceId: string): ProjectPlacementPayload {
  return {
    projectKey: "project-1",
    projectName: "Project",
    workspaceName: workspaceId,
    checkout: {
      cwd: `/repo/${workspaceId}`,
      isGit: true,
      currentBranch: workspaceId,
      remoteUrl: null,
      worktreeRoot: `/repo/${workspaceId}`,
      isPaseoOwnedWorktree: true,
      mainRepoRoot: "/repo",
    },
  };
}

function archivedRow(id: string, archivedAt: Date): ArchivedWorkspacePayload {
  return {
    workspaceId: id,
    agentId: `agent-${id}`,
    archivedAt: archivedAt.toISOString(),
    placement: placement(id),
  };
}

function daysAgo(days: number): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 12);
}

function countOn(activity: ReturnType<typeof useArchiveActivity>, date: Date): number {
  const key = archivedDayKey(date);
  return activity?.weeks.flat().find((day) => day.key === key)?.count ?? 0;
}

function createWrapper(queryClient?: QueryClient) {
  const client = queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return { client, wrapper };
}

describe("nextArchiveActivityLimit", () => {
  it("steps through shared stages up to the target limit", () => {
    expect(nextArchiveActivityLimit(100, 2250)).toBe(400);
    expect(nextArchiveActivityLimit(400, 2250)).toBe(1200);
    expect(nextArchiveActivityLimit(1200, 2250)).toBe(2250);
    expect(nextArchiveActivityLimit(2250, 2250)).toBeNull();
    expect(nextArchiveActivityLimit(2250, 9100)).toBe(4550);
    expect(nextArchiveActivityLimit(4550, 9100)).toBe(9100);
    expect(nextArchiveActivityLimit(9100, 9100)).toBeNull();
  });
});

describe("useArchiveActivity", () => {
  beforeEach(() => {
    hosts.current = [];
    hosts.byServerId.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it("returns null when no hosts are configured or every online host lacks archive listing", () => {
    const { wrapper } = createWrapper();
    const empty = renderHook(() => useArchiveActivity(90), { wrapper });
    expect(empty.result.current).toBeNull();

    hosts.current = [{ serverId: "legacy", status: "online", list: false }];
    const legacy = renderHook(() => useArchiveActivity(90), { wrapper });
    expect(legacy.result.current).toBeNull();
  });

  it("returns an empty three-month sheet right away while hosts connect or before layout width is known", () => {
    hosts.current = [{ serverId: "local", status: "connecting", list: undefined }];
    const { wrapper } = createWrapper();

    const { result } = renderHook(({ days }) => useArchiveActivity(days), {
      wrapper,
      initialProps: { days: null as number | null },
    });

    expect(result.current).not.toBeNull();
    expect(result.current?.weeks.flat().every((day) => day.count === 0)).toBe(true);
    expect(hosts.byServerId.size).toBe(0);
  });

  it("queries each host independently so a fast host darkens the sheet while a slow host is pending", async () => {
    const recent = daysAgo(2);
    const old = daysAgo(130);
    let resolveSlow!: (value: { workspaces: ArchivedWorkspacePayload[]; hasMore: boolean }) => void;

    const fastList = vi.fn().mockResolvedValue({
      workspaces: [archivedRow("fast-1", recent), archivedRow("fast-2", recent)],
      hasMore: false,
    });
    const slowList = vi.fn(
      () =>
        new Promise<{ workspaces: ArchivedWorkspacePayload[]; hasMore: boolean }>((resolve) => {
          resolveSlow = resolve;
        }),
    );

    hosts.current = [
      { serverId: "fast", status: "online", list: true },
      { serverId: "slow", status: "online", list: true },
    ];
    hosts.byServerId.set("fast", fastList);
    hosts.byServerId.set("slow", slowList);

    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useArchiveActivity(182), { wrapper });

    // Starts with an empty 3-month sheet immediately.
    expect(result.current).not.toBeNull();
    const initialWeeks = result.current!.weeks.length;
    expect(countOn(result.current, recent)).toBe(0);

    // Fast host lands while slow host is still pending.
    await waitFor(() => {
      expect(countOn(result.current, recent)).toBe(2);
    });
    expect(result.current?.weeks.length).toBe(initialWeeks);

    // Slow host arrives with another archive on the recent day plus an older one that expands the sheet.
    resolveSlow({
      workspaces: [archivedRow("slow-1", recent), archivedRow("slow-old", old)],
      hasMore: false,
    });

    await waitFor(() => {
      expect(countOn(result.current, recent)).toBe(3);
      expect(result.current!.weeks.length).toBeGreaterThan(initialWeeks);
      expect(countOn(result.current, old)).toBe(1);
    });
  });

  it("progressively fetches deeper stages and stops once history reaches past the window", async () => {
    const recent = daysAgo(1);
    const mid = daysAgo(110);
    const pastWindow = daysAgo(210);

    const listMock = vi.fn(async (limit: number) => {
      if (limit === ARCHIVE_ACTIVITY_LIMIT_STAGES[0]) {
        return { workspaces: [archivedRow("r1", recent)], hasMore: true };
      }
      if (limit === ARCHIVE_ACTIVITY_LIMIT_STAGES[1]) {
        return {
          workspaces: [archivedRow("r1", recent), archivedRow("m1", mid)],
          hasMore: true,
        };
      }
      return {
        workspaces: [
          archivedRow("r1", recent),
          archivedRow("m1", mid),
          archivedRow("p1", pastWindow),
        ],
        hasMore: true,
      };
    });

    hosts.current = [{ serverId: "local", status: "online", list: true }];
    hosts.byServerId.set("local", listMock);

    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useArchiveActivity(182), { wrapper });

    await waitFor(() => {
      expect(listMock).toHaveBeenCalledWith(100);
      expect(listMock).toHaveBeenCalledWith(400);
      expect(listMock).toHaveBeenCalledWith(1200);
      expect(countOn(result.current, mid)).toBe(1);
    });

    // Stopped after 1200 because `pastWindow` (210 days ago) already cleared the 182-day window.
    expect(listMock).not.toHaveBeenCalledWith(2250);
  });

  it("keeps earlier stage rows visible while the next deeper stage is still in flight", async () => {
    const recent = daysAgo(2);
    const older = daysAgo(125);
    let resolveStage2!: (value: {
      workspaces: ArchivedWorkspacePayload[];
      hasMore: boolean;
    }) => void;

    const listMock = vi.fn((limit: number) => {
      if (limit === ARCHIVE_ACTIVITY_LIMIT_STAGES[0]) {
        return Promise.resolve({
          workspaces: [archivedRow("r1", recent), archivedRow("r2", recent)],
          hasMore: true,
        });
      }
      return new Promise<{ workspaces: ArchivedWorkspacePayload[]; hasMore: boolean }>(
        (resolve) => {
          resolveStage2 = resolve;
        },
      );
    });

    hosts.current = [{ serverId: "local", status: "online", list: true }];
    hosts.byServerId.set("local", listMock);

    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useArchiveActivity(182), { wrapper });
    const initialWeeks = result.current!.weeks.length;

    await waitFor(() => {
      expect(listMock).toHaveBeenCalledWith(ARCHIVE_ACTIVITY_LIMIT_STAGES[1]);
    });

    // While stage 2 (400) is still pending, stage 1's rows remain shaded on the sheet.
    expect(countOn(result.current, recent)).toBe(2);
    expect(result.current!.weeks.length).toBe(initialWeeks);

    resolveStage2({
      workspaces: [archivedRow("r1", recent), archivedRow("r2", recent), archivedRow("o1", older)],
      hasMore: false,
    });

    await waitFor(() => {
      expect(result.current!.weeks.length).toBeGreaterThan(initialWeeks);
      expect(countOn(result.current, older)).toBe(1);
    });
  });

  it("reuses the highest cached stage on remount instead of refiring earlier stages", async () => {
    const recent = daysAgo(3);
    const { client, wrapper } = createWrapper();
    client.setQueryData(archivedWorkspacesQueryKey(["local"], 400), {
      workspaces: [
        {
          key: "local:cached-1",
          serverId: "local",
          workspaceId: "cached-1",
          agentId: "agent-1",
          name: "cached-1",
          branch: "cached-1",
          projectId: "project-1",
          projectName: "Project",
          iconWorkingDir: "/repo",
          archivedAt: recent,
        },
      ],
      hasMore: false,
    });

    const listMock = vi.fn().mockResolvedValue({
      workspaces: [archivedRow("cached-1", recent)],
      hasMore: false,
    });
    hosts.current = [{ serverId: "local", status: "online", list: true }];
    hosts.byServerId.set("local", listMock);

    const { result } = renderHook(() => useArchiveActivity(182), { wrapper });

    expect(countOn(result.current, recent)).toBe(1);
    await waitFor(() => {
      expect(listMock).toHaveBeenCalledWith(400);
    });
    expect(listMock).not.toHaveBeenCalledWith(100);
  });
});
