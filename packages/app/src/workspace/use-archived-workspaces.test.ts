/** @vitest-environment jsdom */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentHistoryResult } from "@/hooks/use-agent-history";
import { useArchivedWorkspaces } from "@/workspace/use-archived-workspaces";

const { history } = vi.hoisted(() => ({
  history: { current: {} as Partial<AgentHistoryResult> },
}));

vi.mock("@/hooks/use-agent-history", () => ({
  useAgentHistory: () => history.current,
}));
vi.mock("@/workspace/use-archived-workspace-count", () => ({
  useArchivedWorkspaceCount: () => null,
}));

function setHistory(input: Partial<AgentHistoryResult>) {
  history.current = { ...history.current, ...input };
}

describe("useArchivedWorkspaces", () => {
  const loadMore = vi.fn();

  beforeEach(() => {
    loadMore.mockReset();
    history.current = {
      agents: [],
      hasMore: true,
      isLoadingMore: false,
      isError: false,
      loadMore,
    };
  });

  it("loads older History only while the end of the stack is on screen", () => {
    const { result, rerender } = renderHook(() => useArchivedWorkspaces());
    expect(loadMore).not.toHaveBeenCalled();

    act(() => result.current.setEndVisible(true));
    expect(loadMore).toHaveBeenCalledTimes(1);

    act(() => result.current.setEndVisible(false));
    setHistory({ isLoadingMore: true });
    rerender();
    setHistory({ isLoadingMore: false });
    rerender();
    expect(loadMore).toHaveBeenCalledTimes(1);
  });

  it("keeps loading pages while the end stays on screen, until History runs out", () => {
    const { result, rerender } = renderHook(() => useArchivedWorkspaces());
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
    const { result, rerender } = renderHook(() => useArchivedWorkspaces());
    act(() => result.current.setEndVisible(true));

    setHistory({ isLoadingMore: true });
    rerender();
    setHistory({ isLoadingMore: false, isError: true });
    rerender();
    expect(loadMore).toHaveBeenCalledTimes(1);
  });
});
