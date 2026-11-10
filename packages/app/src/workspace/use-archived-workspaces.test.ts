/** @vitest-environment jsdom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectPlacementPayload } from "@getpaseo/protocol/messages";
import type { AgentHistoryResult } from "@/hooks/use-agent-history";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import {
  ARCHIVED_WORKSPACES_PAGE_SIZE,
  useArchivedWorkspaces,
} from "@/workspace/use-archived-workspaces";

const { history, hosts } = vi.hoisted(() => ({
  history: { current: {} as Partial<AgentHistoryResult> },
  hosts: {
    current: [] as { serverId: string; list: boolean }[],
    listArchivedWorkspaces: null as unknown as ReturnType<typeof vi.fn>,
  },
}));

vi.mock("@/hooks/use-agent-history", () => ({
  useAgentHistory: () => history.current,
}));
vi.mock("@/workspace/use-archived-workspace-count", () => ({
  useArchivedWorkspaceCount: () => null,
}));
vi.mock("@/runtime/host-runtime", () => ({
  useHosts: () => hosts.current.map(({ serverId }) => ({ serverId })),
  useHostRuntimeConnectionStatuses: (serverIds: string[]) =>
    new Map(serverIds.map((serverId) => [serverId, "online"])),
  getHostRuntimeStore: () => ({
    getClient: () => ({ listArchivedWorkspaces: hosts.listArchivedWorkspaces }),
  }),
}));
vi.mock("@/runtime/host-features", () => ({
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

const loadMore = vi.fn();

function resetHistory() {
  loadMore.mockReset();
  hosts.listArchivedWorkspaces = vi.fn();
  history.current = {
    agents: [],
    hasMore: true,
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
