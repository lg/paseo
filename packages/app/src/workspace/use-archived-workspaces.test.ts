/** @vitest-environment jsdom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectPlacementPayload } from "@getpaseo/protocol/messages";
import type { AgentHistoryResult } from "@/hooks/use-agent-history";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import {
  ARCHIVED_WORKSPACES_PAGE_SIZE,
  useArchivedWorkspaceAgentId,
  useArchivedWorkspaces,
} from "@/workspace/use-archived-workspaces";

const { history, historyOptions, hosts } = vi.hoisted(() => ({
  history: { current: {} as Partial<AgentHistoryResult> },
  historyOptions: { last: undefined as { enabled?: boolean } | undefined },
  hosts: {
    current: [] as { serverId: string; list: boolean; status?: string }[],
    listArchivedWorkspaces: null as unknown as ReturnType<typeof vi.fn>,
    byServerId: new Map<string, ReturnType<typeof vi.fn>>(),
  },
}));

vi.mock("@/hooks/use-agent-history", () => ({
  useAgentHistory: (options?: { enabled?: boolean }) => {
    historyOptions.last = options;
    return history.current;
  },
}));
vi.mock("@/workspace/use-archived-workspace-count", () => ({
  useArchivedWorkspaceCount: () => null,
}));
vi.mock("@/runtime/host-runtime", () => ({
  useHosts: () => hosts.current.map(({ serverId }) => ({ serverId })),
  useHostRuntimeClient: (serverId: string) => ({
    listArchivedWorkspaces: hosts.byServerId.get(serverId) ?? hosts.listArchivedWorkspaces,
  }),
  useHostRuntimeIsConnected: (serverId: string) =>
    (hosts.current.find((host) => host.serverId === serverId)?.status ?? "online") === "online",
  useHostRuntimeConnectionStatuses: (serverIds: string[]) =>
    new Map(
      serverIds.map((serverId) => [
        serverId,
        hosts.current.find((host) => host.serverId === serverId)?.status ?? "online",
      ]),
    ),
  getHostRuntimeStore: () => ({
    getClient: (serverId: string) => ({
      listArchivedWorkspaces: hosts.byServerId.get(serverId) ?? hosts.listArchivedWorkspaces,
    }),
  }),
}));
vi.mock("@/runtime/host-features", () => ({
  useHostFeature: (serverId: string) =>
    hosts.current.find((host) => host.serverId === serverId)?.list === true,
  useHostFeatureMap: (serverIds: string[]) =>
    new Map(
      serverIds.map((serverId) => [
        serverId,
        hosts.current.find((host) => host.serverId === serverId)?.list === true,
      ]),
    ),
}));

function setHistory(input: Partial<AgentHistoryResult>) {
  history.current = { ...history.current, ...input };
}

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

function renderArchived() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
  return renderHook(() => useArchivedWorkspaces(), { wrapper });
}

afterEach(() => {
  cleanup();
});

const loadMore = vi.fn();

function resetHistory() {
  loadMore.mockReset();
  hosts.listArchivedWorkspaces = vi.fn();
  hosts.byServerId.clear();
  historyOptions.last = undefined;
  history.current = {
    agents: [],
    hasMore: true,
    isLoading: false,
    isLoadingMore: false,
    isError: false,
    loadMore,
  };
}

function workspaceKeys(result: { current: ReturnType<typeof useArchivedWorkspaces> }) {
  return result.current.workspaces.map((workspace) => workspace.key);
}

describe("useArchivedWorkspaces on hosts that list archived workspaces", () => {
  beforeEach(() => {
    resetHistory();
    hosts.current = [{ serverId: "new", list: true }];
  });

  it("shows a workspace whose agent is not archived", async () => {
    hosts.listArchivedWorkspaces.mockResolvedValue({
      workspaces: [
        {
          workspaceId: "sun",
          archivedAt: "2026-11-04T21:28:01.264Z",
          agentId: "live-agent",
          placement: placement("sun"),
        },
      ],
      hasMore: false,
    });
    // History has the agent, but not as archived.
    setHistory({
      agents: [{ id: "live-agent", serverId: "new", archivedAt: null } as AggregatedAgent],
    });

    const { result } = renderArchived();

    await waitFor(() => expect(workspaceKeys(result)).toEqual(["new:sun"]));
    expect(result.current.workspaces[0]?.agentId).toBe("live-agent");
    expect(result.current.hasMore).toBe(false);
  });

  it("asks for more while the end of the stack is on screen, and leaves History alone", async () => {
    hosts.listArchivedWorkspaces.mockResolvedValue({ workspaces: [], hasMore: true });
    const { result } = renderArchived();
    await waitFor(() =>
      expect(hosts.listArchivedWorkspaces).toHaveBeenCalledWith(ARCHIVED_WORKSPACES_PAGE_SIZE),
    );
    await waitFor(() => expect(result.current.hasMore).toBe(true));

    hosts.listArchivedWorkspaces.mockResolvedValue({ workspaces: [], hasMore: false });
    act(() => result.current.setEndVisible(true));

    await waitFor(() =>
      expect(hosts.listArchivedWorkspaces).toHaveBeenCalledWith(2 * ARCHIVED_WORKSPACES_PAGE_SIZE),
    );
    await waitFor(() => expect(result.current.hasMore).toBe(false));
    expect(hosts.listArchivedWorkspaces).not.toHaveBeenCalledWith(
      3 * ARCHIVED_WORKSPACES_PAGE_SIZE,
    );
    expect(loadMore).not.toHaveBeenCalled();
  });

  it("stays loading while hosts are connecting and settles once empty", async () => {
    hosts.current = [{ serverId: "new", list: true, status: "connecting" }];
    hosts.listArchivedWorkspaces.mockResolvedValue({ workspaces: [], hasMore: false });

    const { result, rerender } = renderArchived();
    expect(result.current.loading).toBe(true);
    expect(result.current.workspaces).toEqual([]);
    expect(historyOptions.last?.enabled).toBe(false);

    hosts.current = [{ serverId: "new", list: true, status: "online" }];
    rerender();
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.workspaces).toEqual([]);
  });

  it("shows a fast host's archived workspaces while another host is still loading", async () => {
    const fast = vi.fn().mockResolvedValue({
      workspaces: [
        {
          workspaceId: "sun",
          archivedAt: "2026-11-04T21:28:01.264Z",
          agentId: "agent-1",
          placement: placement("sun"),
        },
      ],
      hasMore: false,
    });
    const slow = vi.fn(() => new Promise(() => {}));
    hosts.current = [
      { serverId: "fast", list: true, status: "online" },
      { serverId: "slow", list: true, status: "online" },
    ];
    hosts.byServerId.set("fast", fast);
    hosts.byServerId.set("slow", slow);

    const { result } = renderArchived();
    await waitFor(() => expect(workspaceKeys(result)).toEqual(["fast:sun"]));
    expect(result.current.loading).toBe(false);
    expect(historyOptions.last?.enabled).toBe(false);
  });

  it("keeps previously loaded archived workspaces on screen while a host reconnects", async () => {
    hosts.listArchivedWorkspaces.mockResolvedValue({
      workspaces: [
        {
          workspaceId: "sun",
          archivedAt: "2026-11-04T21:28:01.264Z",
          agentId: "agent-1",
          placement: placement("sun"),
        },
      ],
      hasMore: false,
    });

    const { result, rerender } = renderArchived();
    await waitFor(() => expect(workspaceKeys(result)).toEqual(["new:sun"]));

    hosts.current = [{ serverId: "new", list: true, status: "connecting" }];
    rerender();
    expect(workspaceKeys(result)).toEqual(["new:sun"]);
  });
});

describe("useArchivedWorkspaces when a heat map day is pressed", () => {
  beforeEach(() => {
    resetHistory();
    hosts.current = [{ serverId: "new", list: true }];
    useSidebarCollapsedSectionsStore.setState({ archivedRevealDay: null });
  });

  it("loads the pages that reach the day", async () => {
    hosts.listArchivedWorkspaces.mockResolvedValue({ workspaces: [], hasMore: true });
    renderArchived();
    await waitFor(() =>
      expect(hosts.listArchivedWorkspaces).toHaveBeenCalledWith(ARCHIVED_WORKSPACES_PAGE_SIZE),
    );

    // Braces, since the persisted store's actions return a promise that `act` would wait on.
    act(() => {
      useSidebarCollapsedSectionsStore
        .getState()
        .revealArchivedDay({ key: "2026-10-13", rowCount: 2 * ARCHIVED_WORKSPACES_PAGE_SIZE + 1 });
    });

    await waitFor(() =>
      expect(hosts.listArchivedWorkspaces).toHaveBeenCalledWith(3 * ARCHIVED_WORKSPACES_PAGE_SIZE),
    );
    expect(hosts.listArchivedWorkspaces).not.toHaveBeenCalledWith(
      2 * ARCHIVED_WORKSPACES_PAGE_SIZE,
    );
  });

  it("asks for nothing more when the day is within the loaded page", async () => {
    hosts.listArchivedWorkspaces.mockResolvedValue({ workspaces: [], hasMore: true });
    const { result } = renderArchived();
    await waitFor(() => expect(result.current.hasMore).toBe(true));

    vi.useFakeTimers();
    act(() => {
      useSidebarCollapsedSectionsStore
        .getState()
        .revealArchivedDay({ key: "2026-11-8", rowCount: ARCHIVED_WORKSPACES_PAGE_SIZE });
    });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    vi.useRealTimers();

    expect(hosts.listArchivedWorkspaces).not.toHaveBeenCalledWith(
      2 * ARCHIVED_WORKSPACES_PAGE_SIZE,
    );
  });

  it("resolves the latest agent id for a matching archived workspace when enabled", async () => {
    hosts.listArchivedWorkspaces.mockResolvedValue({
      workspaces: [
        {
          workspaceId: "ws-archived",
          archivedAt: "2026-04-20T00:00:00.000Z",
          agentId: "agent-latest",
          placement: placement("ws-archived"),
        },
      ],
      hasMore: false,
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useArchivedWorkspaceAgentId({
          serverId: "new",
          workspaceId: "ws-archived",
          enabled,
        }),
      { wrapper, initialProps: { enabled: false } },
    );

    expect(result.current).toBeNull();
    expect(hosts.listArchivedWorkspaces).not.toHaveBeenCalled();

    rerender({ enabled: true });
    await waitFor(() => expect(result.current).toBe("agent-latest"));
  });
});

function onePerPage(limit: number) {
  return Array.from({ length: limit / ARCHIVED_WORKSPACES_PAGE_SIZE }, (_, index) => ({
    workspaceId: `row-${index}`,
    archivedAt: `2026-11-0${index + 1}T12:00:00.000Z`,
    agentId: `agent-${index}`,
    placement: placement(`row-${index}`),
  }));
}

describe("useArchivedWorkspaces when the Archived drawer closes", () => {
  beforeEach(() => {
    resetHistory();
    hosts.current = [{ serverId: "new", list: true }];
    useSidebarCollapsedSectionsStore.setState({ archivedExpanded: true, archivedRevealDay: null });
  });

  it("goes back to the first page", async () => {
    // One row a page, so the row count says how many pages are loaded.
    hosts.listArchivedWorkspaces.mockImplementation(async (limit: number) => ({
      workspaces: onePerPage(limit),
      hasMore: true,
    }));
    const { result } = renderArchived();
    await waitFor(() => expect(result.current.workspaces).toHaveLength(1));
    act(() => result.current.setEndVisible(true));
    await waitFor(() => expect(result.current.workspaces.length).toBeGreaterThan(1));
    act(() => result.current.setEndVisible(false));

    act(() => {
      useSidebarCollapsedSectionsStore.setState({ archivedExpanded: false });
    });

    await waitFor(() => expect(result.current.workspaces).toHaveLength(1));
  });
});

describe("useArchivedWorkspaces on hosts that predate the list", () => {
  beforeEach(() => {
    resetHistory();
    hosts.current = [{ serverId: "old", list: false }];
  });

  it("loads older History only while the end of the stack is on screen", () => {
    const { result, rerender } = renderArchived();
    expect(loadMore).not.toHaveBeenCalled();

    act(() => result.current.setEndVisible(true));
    expect(loadMore).toHaveBeenCalledTimes(1);

    act(() => result.current.setEndVisible(false));
    setHistory({ isLoadingMore: true });
    rerender();
    setHistory({ isLoadingMore: false });
    rerender();
    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(hosts.listArchivedWorkspaces).not.toHaveBeenCalled();
  });

  it("keeps loading pages while the end stays on screen, until History runs out", () => {
    const { result, rerender } = renderArchived();
    act(() => result.current.setEndVisible(true));
    expect(loadMore).toHaveBeenCalledTimes(1);

    // A page arrives with no archived workspaces, so the end is still on screen.
    setHistory({ isLoadingMore: true });
    rerender();
    setHistory({ isLoadingMore: false, agents: [] });
    rerender();
    expect(loadMore).toHaveBeenCalledTimes(2);

    setHistory({ isLoadingMore: true });
    rerender();
    setHistory({ isLoadingMore: false, hasMore: false, agents: [] });
    rerender();
    expect(loadMore).toHaveBeenCalledTimes(2);
  });

  it("stops after a page fails instead of retrying in a loop", () => {
    const { result, rerender } = renderArchived();
    act(() => result.current.setEndVisible(true));

    setHistory({ isLoadingMore: true });
    rerender();
    setHistory({ isLoadingMore: false, isError: true });
    rerender();
    expect(loadMore).toHaveBeenCalledTimes(1);
  });
});
