/** @vitest-environment jsdom */
import { act, renderHook } from "@testing-library/react";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearWorkspaceArchivePending } from "@/contexts/session-workspace-upserts";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useSessionStore, type WorkspaceDescriptor } from "@/stores/session-store";
import { seedSessionHosts } from "@/test/seed-session";
import { useWorkspaceArchive } from "@/workspace/use-workspace-archive";

const { confirmDialogMock } = vi.hoisted(() => ({ confirmDialogMock: vi.fn() }));

vi.mock("@/contexts/toast-context", () => ({
  useToast: () => ({ error: vi.fn() }),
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
    vi.spyOn(getHostRuntimeStore(), "getClient").mockReturnValue({
      archiveWorkspace,
    } as unknown as DaemonClient);
    const exitAnimation = deferred();
    const beforeHide = vi.fn(() => exitAnimation.promise);
    const { result } = renderHook(() =>
      useWorkspaceArchive({
        serverId: SERVER_ID,
        workspaceId: "workspace-1",
        workspaceKind: "worktree",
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
  });

  it("does not run beforeHide when the archive confirmation is declined", async () => {
    confirmDialogMock.mockResolvedValue(false);
    const beforeHide = vi.fn(async () => {});
    const { result } = renderHook(() =>
      useWorkspaceArchive({
        serverId: SERVER_ID,
        workspaceId: "workspace-1",
        workspaceKind: "worktree",
        name: "workspace-1",
        isDirty: true,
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
