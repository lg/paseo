/** @vitest-environment jsdom */
import { act, renderHook } from "@testing-library/react";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { deleteWorkspaceAgents, useWorkspaceDelete } from "@/workspace/use-workspace-delete";

const { toastError, confirmDialog } = vi.hoisted(() => ({
  toastError: vi.fn(),
  confirmDialog: vi.fn(),
}));

vi.mock("@/contexts/toast-context", () => ({
  useToast: () => ({ error: toastError }),
}));
vi.mock("@/utils/confirm-dialog", () => ({ confirmDialog }));

const TARGET = {
  serverId: "use-workspace-delete-test",
  workspaceId: "workspace-1",
  projectId: "project-1",
  name: "fix-login",
};

function entry(id: string, workspaceId: string) {
  return { agent: { id, workspaceId } };
}

/** History in pages, each answered in turn. */
function historyClient(pages: ReturnType<typeof entry>[][]) {
  const fetchAgentHistory = vi.fn(async (options?: { page?: { cursor?: string } }) => {
    const index = options?.page?.cursor ? Number(options.page.cursor) : 0;
    const hasMore = index + 1 < pages.length;
    return {
      entries: pages[index],
      pageInfo: { hasMore, nextCursor: hasMore ? String(index + 1) : null },
    };
  });
  const deleteAgent = vi.fn(async (_agentId: string) => {});
  return {
    fetchAgentHistory,
    deleteAgent,
    client: { fetchAgentHistory, deleteAgent } as unknown as DaemonClient,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  toastError.mockReset();
  confirmDialog.mockReset();
});

describe("deleteWorkspaceAgents", () => {
  it("deletes the workspace's agents from every page of its project's history", async () => {
    const history = historyClient([
      [entry("a1", "workspace-1"), entry("a2", "workspace-2")],
      [entry("a3", "workspace-1")],
    ]);

    await deleteWorkspaceAgents(history.client, TARGET);

    expect(history.fetchAgentHistory).toHaveBeenCalledWith(
      expect.objectContaining({ filter: { projectKeys: ["project-1"] } }),
    );
    expect(history.fetchAgentHistory).toHaveBeenCalledTimes(2);
    expect(history.deleteAgent.mock.calls.map(([agentId]) => agentId)).toEqual(["a1", "a3"]);
  });
});

describe("useWorkspaceDelete", () => {
  it("does nothing when the confirmation is declined", async () => {
    const history = historyClient([[entry("a1", "workspace-1")]]);
    vi.spyOn(getHostRuntimeStore(), "getClient").mockReturnValue(history.client);
    confirmDialog.mockResolvedValue(false);
    const { result } = renderHook(() => useWorkspaceDelete(TARGET));

    await act(async () => result.current.deleteWorkspace());

    expect(confirmDialog).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Delete fix-login?", destructive: true }),
    );
    expect(history.deleteAgent).not.toHaveBeenCalled();
  });

  it("deletes once confirmed", async () => {
    const history = historyClient([[entry("a1", "workspace-1")]]);
    vi.spyOn(getHostRuntimeStore(), "getClient").mockReturnValue(history.client);
    confirmDialog.mockResolvedValue(true);
    const { result } = renderHook(() => useWorkspaceDelete(TARGET));

    await act(async () => result.current.deleteWorkspace());

    expect(history.deleteAgent).toHaveBeenCalledWith("a1");
    expect(result.current.pending).toBe(false);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("shows the host's error when a delete fails", async () => {
    const history = historyClient([[entry("a1", "workspace-1")]]);
    history.deleteAgent.mockRejectedValue(new Error("Agent is busy"));
    vi.spyOn(getHostRuntimeStore(), "getClient").mockReturnValue(history.client);
    confirmDialog.mockResolvedValue(true);
    const { result } = renderHook(() => useWorkspaceDelete(TARGET));

    await act(async () => result.current.deleteWorkspace());

    expect(toastError).toHaveBeenCalledWith("Agent is busy");
    expect(result.current.pending).toBe(false);
  });
});
