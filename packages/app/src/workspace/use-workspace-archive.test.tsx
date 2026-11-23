/** @vitest-environment jsdom */
import { act, renderHook } from "@testing-library/react";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearWorkspaceArchivePending } from "@/contexts/session-workspace-upserts";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useSessionStore, type WorkspaceDescriptor } from "@/stores/session-store";
import { seedSessionHosts } from "@/test/seed-session";
import { useWorkspaceArchive } from "@/workspace/use-workspace-archive";

const { confirmDialogMock, toastShowMock, toastErrorMock } = vi.hoisted(() => ({
  confirmDialogMock: vi.fn(),
  toastShowMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/contexts/toast-context", () => ({
  useToast: () => ({ show: toastShowMock, error: toastErrorMock }),
}));
vi.mock("@/utils/confirm-dialog", () => ({
  confirmDialog: confirmDialogMock,
}));

const SERVER_ID = "use-workspace-archive-test";

function workspace(input?: Partial<WorkspaceDescriptor>): WorkspaceDescriptor {
  return {
    id: "workspace-1",
    projectId: "project-1",
    projectDisplayName: "Project",
    projectRootPath: "/repo/project",
    workspaceDirectory: "/repo/project/workspace-1",
    projectKind: "git",
    workspaceKind: "worktree",
    name: "workspace-1",
    status: "done",
    archivingAt: null,
    statusEnteredAt: null,
    createdAt: null,
    lastUserMessageAt: null,
    diffStat: null,
    scripts: [],
    ...input,
  };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((promiseResolve) => {
    resolve = promiseResolve;
  });
  return { promise, resolve };
}

function isListed(id: string): boolean {
  return useSessionStore.getState().sessions[SERVER_ID]?.workspaces.has(id) ?? false;
}

beforeEach(() => {
  seedSessionHosts([SERVER_ID]);
  useSessionStore.getState().initializeSession(SERVER_ID, {} as DaemonClient);
  getHostRuntimeStore().acceptWorkspaceSnapshots(SERVER_ID, [workspace()]);
});

afterEach(() => {
  vi.restoreAllMocks();
  confirmDialogMock.mockReset();
  toastShowMock.mockReset();
  toastErrorMock.mockReset();
  clearWorkspaceArchivePending({ serverId: SERVER_ID, workspaceId: "workspace-1" });
  seedSessionHosts([]);
  useSessionStore.setState((state) => ({ ...state, sessions: {} }));
});

describe("useWorkspaceArchive beforeHide", () => {
  it("keeps the workspace listed until beforeHide resolves, then archives it", async () => {
    const archiveWorkspace = vi.fn(async (workspaceId: string) => ({
      requestId: "request",
      workspaceId,
      archivedAt: null,
      error: null,
    }));
    // The host says the worktree is clean, so the archive starts without a warning.
    const getCheckoutStatus = vi.fn(async () => ({
      isDirty: false,
      aheadOfOrigin: 0,
      error: null,
    }));
    vi.spyOn(getHostRuntimeStore(), "getClient").mockReturnValue({
      archiveWorkspace,
      getCheckoutStatus,
    } as unknown as DaemonClient);
    const exitAnimation = deferred();
    const beforeHide = vi.fn(() => exitAnimation.promise);
    const { result } = renderHook(() =>
      useWorkspaceArchive({
        serverId: SERVER_ID,
        workspaceId: "workspace-1",
        workspaceKind: "worktree",
        workspaceDirectory: "/repo/workspace-1",
        name: "workspace-1",
        onArchiveStarted: () => {},
        beforeHide,
      }),
    );

    await act(async () => {
      result.current.archive();
    });

    expect(beforeHide).toHaveBeenCalledTimes(1);
    expect(isListed("workspace-1")).toBe(true);
    expect(archiveWorkspace).not.toHaveBeenCalled();

    await act(async () => {
      exitAnimation.resolve();
    });

    expect(isListed("workspace-1")).toBe(false);
    expect(archiveWorkspace).toHaveBeenCalledWith("workspace-1");
    expect(toastShowMock).not.toHaveBeenCalled();
  });

  it("archives without showing a toast even when the host advertises archive undo", async () => {
    useSessionStore.setState((state) => ({
      ...state,
      sessions: {
        ...state.sessions,
        [SERVER_ID]: {
          ...state.sessions[SERVER_ID],
          serverInfo: {
            serverId: SERVER_ID,
            hostname: "test-host",
            version: "0.17.1",
            features: { workspaceArchiveUndo: true },
          },
        },
      },
    }));
    const archiveWorkspace = vi.fn(async (workspaceId: string) => ({
      requestId: "request",
      workspaceId,
      archivedAt: null,
      error: null,
    }));
    const getCheckoutStatus = vi.fn(async () => ({
      isDirty: false,
      aheadOfOrigin: 0,
      error: null,
    }));
    vi.spyOn(getHostRuntimeStore(), "getClient").mockReturnValue({
      archiveWorkspace,
      getCheckoutStatus,
    } as unknown as DaemonClient);

    const { result } = renderHook(() =>
      useWorkspaceArchive({
        serverId: SERVER_ID,
        workspaceId: "workspace-1",
        workspaceKind: "worktree",
        workspaceDirectory: "/repo/workspace-1",
        name: "workspace-1",
        onArchiveStarted: () => {},
      }),
    );

    await act(async () => {
      result.current.archive();
    });

    expect(isListed("workspace-1")).toBe(false);
    expect(archiveWorkspace).toHaveBeenCalledWith("workspace-1");
    expect(toastShowMock).not.toHaveBeenCalled();
    expect(toastErrorMock).not.toHaveBeenCalled();
  });

  it("does not run beforeHide when the archive confirmation is declined", async () => {
    confirmDialogMock.mockResolvedValue(false);
    // The warning comes from the host's git state: the worktree has uncommitted changes.
    const getCheckoutStatus = vi.fn(async () => ({ isDirty: true, aheadOfOrigin: 0, error: null }));
    vi.spyOn(getHostRuntimeStore(), "getClient").mockReturnValue({
      getCheckoutStatus,
    } as unknown as DaemonClient);
    const beforeHide = vi.fn(async () => {});
    const { result } = renderHook(() =>
      useWorkspaceArchive({
        serverId: SERVER_ID,
        workspaceId: "workspace-1",
        workspaceKind: "worktree",
        workspaceDirectory: "/repo/workspace-1",
        name: "workspace-1",
        onArchiveStarted: () => {},
        beforeHide,
      }),
    );

    await act(async () => {
      result.current.archive();
    });

    expect(confirmDialogMock).toHaveBeenCalledTimes(1);
    expect(beforeHide).not.toHaveBeenCalled();
    expect(isListed("workspace-1")).toBe(true);
  });
});

describe("useWorkspaceArchive deleteWorkspace", () => {
  function deleteClient(input?: { isDirty?: boolean }) {
    const calls: string[] = [];
    const archiveWorkspace = vi.fn(async (workspaceId: string) => {
      calls.push(`archive:${workspaceId}`);
      return { requestId: "request", workspaceId, archivedAt: null, error: null };
    });
    const fetchAgentHistory = vi.fn(async () => ({
      entries: [
        { agent: { id: "a1", workspaceId: "workspace-1" } },
        { agent: { id: "a2", workspaceId: "workspace-2" } },
      ],
      pageInfo: { hasMore: false, nextCursor: null },
    }));
    const deleteAgent = vi.fn(async (agentId: string) => {
      calls.push(`delete:${agentId}`);
    });
    const getCheckoutStatus = vi.fn(async () => ({
      isDirty: input?.isDirty ?? false,
      aheadOfOrigin: 0,
      error: null,
    }));
    vi.spyOn(getHostRuntimeStore(), "getClient").mockReturnValue({
      archiveWorkspace,
      fetchAgentHistory,
      deleteAgent,
      getCheckoutStatus,
    } as unknown as DaemonClient);
    return { calls, archiveWorkspace, deleteAgent };
  }

  function renderDelete() {
    return renderHook(() =>
      useWorkspaceArchive({
        serverId: SERVER_ID,
        workspaceId: "workspace-1",
        projectId: "project-1",
        workspaceKind: "worktree",
        workspaceDirectory: "/repo/fix-login",
        name: "fix-login",
        onArchiveStarted: () => {},
      }),
    );
  }

  it("archives the workspace, then deletes its agents", async () => {
    confirmDialogMock.mockResolvedValue(true);
    const client = deleteClient();
    const { result } = renderDelete();

    await act(async () => {
      result.current.deleteWorkspace();
    });

    expect(confirmDialogMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Delete fix-login?", destructive: true }),
    );
    expect(client.calls).toEqual(["archive:workspace-1", "delete:a1"]);
    expect(isListed("workspace-1")).toBe(false);
  });

  it("asks once, listing the worktree's risks, and does nothing when declined", async () => {
    confirmDialogMock.mockResolvedValue(false);
    const client = deleteClient({ isDirty: true });
    const { result } = renderDelete();

    await act(async () => {
      result.current.deleteWorkspace();
    });

    expect(confirmDialogMock).toHaveBeenCalledTimes(1);
    expect(confirmDialogMock.mock.calls[0][0].message).toContain("\n");
    expect(client.archiveWorkspace).not.toHaveBeenCalled();
    expect(client.deleteAgent).not.toHaveBeenCalled();
    expect(isListed("workspace-1")).toBe(true);
  });
});
