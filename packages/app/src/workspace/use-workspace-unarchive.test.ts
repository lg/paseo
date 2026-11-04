/** @vitest-environment jsdom */
import { act, renderHook } from "@testing-library/react";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { useWorkspaceUnarchive } from "@/workspace/use-workspace-unarchive";

const { toastError, navigateToAgent } = vi.hoisted(() => ({
  toastError: vi.fn(),
  navigateToAgent: vi.fn(),
}));

vi.mock("@/contexts/toast-context", () => ({
  useToast: () => ({ error: toastError }),
}));
vi.mock("@/utils/navigate-to-agent", () => ({ navigateToAgent }));

const INPUT = {
  serverId: "use-workspace-unarchive-test",
  workspaceId: "workspace-1",
  agentId: "agent-1",
};

function deferred(): {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
} {
  let resolve: () => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<void>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

function stubClient(restoreWorkspace: (workspaceId: string) => Promise<void>): void {
  vi.spyOn(getHostRuntimeStore(), "getClient").mockReturnValue({
    restoreWorkspace,
    fetchAgent: async () => ({ agent: { id: INPUT.agentId, archivedAt: null }, project: null }),
  } as unknown as DaemonClient);
}

afterEach(() => {
  vi.restoreAllMocks();
  toastError.mockReset();
  navigateToAgent.mockReset();
  useSidebarCollapsedSectionsStore.setState({ archivedCloseRequested: false });
});

describe("useWorkspaceUnarchive", () => {
  it("opens the workspace, then restores it and closes the drawer once the host answers", async () => {
    const restore = deferred();
    const restoreWorkspace = vi.fn(() => restore.promise);
    stubClient(restoreWorkspace);
    const { result } = renderHook(() => useWorkspaceUnarchive(INPUT));

    act(() => result.current.unarchive());

    expect(navigateToAgent).toHaveBeenCalledWith({ ...INPUT, pin: true });
    expect(restoreWorkspace).toHaveBeenCalledWith("workspace-1");
    expect(result.current.pending).toBe(true);
    expect(useSidebarCollapsedSectionsStore.getState().archivedCloseRequested).toBe(false);
    await act(async () => restore.resolve());
    expect(result.current.pending).toBe(false);
    expect(useSidebarCollapsedSectionsStore.getState().archivedCloseRequested).toBe(true);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("shows the host's error and clears pending when the restore fails", async () => {
    const restore = deferred();
    stubClient(() => restore.promise);
    const { result } = renderHook(() => useWorkspaceUnarchive(INPUT));

    act(() => result.current.unarchive());
    await act(async () => restore.reject(new Error("Worktree path is taken")));

    expect(toastError).toHaveBeenCalledWith("Worktree path is taken");
    expect(result.current.pending).toBe(false);
    expect(useSidebarCollapsedSectionsStore.getState().archivedCloseRequested).toBe(false);
  });

  it("shows a toast without a request when the host is disconnected", () => {
    vi.spyOn(getHostRuntimeStore(), "getClient").mockReturnValue(null);
    const { result } = renderHook(() => useWorkspaceUnarchive(INPUT));

    act(() => result.current.unarchive());

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(result.current.pending).toBe(false);
  });
});
