import { describe, expect, it, vi } from "vitest";
import type { ToastApi } from "@/components/toast-host";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import {
  archiveSelectedWorkspaces,
  type BulkArchiveClient,
  type BulkArchiveWorkspacesDeps,
} from "./archive-selected";

function makeEntry(
  overrides: Partial<SidebarWorkspaceEntry> & { workspaceId: string },
): SidebarWorkspaceEntry {
  return {
    workspaceKey: `srv:${overrides.workspaceId}`,
    serverId: "srv",
    projectViewKey: "prj-view",
    projectName: "Repo",
    projectRootPath: "/repo",
    workspaceDirectory: `/repo/${overrides.workspaceId}`,
    workspaceDirectoryLabel: overrides.workspaceId,
    projectKind: "git",
    workspaceKind: "local_checkout",
    name: overrides.workspaceId,
    title: null,
    currentBranch: overrides.workspaceId,
    statusBucket: "done",
    statusEnteredAt: null,
    archivingAt: null,
    diffStat: null,
    prHint: null,
    pinnedAt: null,
    snoozedUntil: null,
    background: false,
    labels: [],
    scripts: [],
    hasRunningScripts: false,
    archiveHasUncommittedChanges: null,
    archiveUnpushedCommitCount: null,
    ...overrides,
  };
}

function createFakeToast(): { toast: ToastApi; errors: string[] } {
  const errors: string[] = [];
  return {
    errors,
    toast: {
      show: () => () => {},
      copied: () => {},
      error: (message) => errors.push(message),
    },
  };
}

function createFakeClient(): BulkArchiveClient {
  return {
    archiveWorkspace: async () => ({ error: null }),
    getCheckoutStatus: async () =>
      ({
        isGit: true,
        isDirty: false,
        aheadOfOrigin: 0,
      }) as Awaited<ReturnType<BulkArchiveClient["getCheckoutStatus"]>>,
  };
}

describe("archiveSelectedWorkspaces", () => {
  it("archives multiple workspaces and redirects active workspace first", async () => {
    const order: string[] = [];
    const client = createFakeClient();
    const { toast, errors } = createFakeToast();
    const confirmRiskyBulkArchive = vi.fn(async () => true);
    const purgeWorkspaceState = vi.fn((workspace: { workspaceId: string }) => {
      order.push(`purge:${workspace.workspaceId}`);
    });
    const deps: BulkArchiveWorkspacesDeps = {
      getClient: () => client,
      readWorktreeRisk: async () => ({ isDirty: false, aheadOfOrigin: 0 }),
      confirmRiskyBulkArchive,
      archiveWorkspace: async (input) => {
        order.push(`archive:${input.workspace.workspaceId}`);
        return "archived";
      },
      purgeWorkspaceState,
      redirectActiveWorkspace: (workspace) => {
        order.push(`redirect:${workspace.workspaceId}`);
      },
    };

    const ok = await archiveSelectedWorkspaces({
      workspaces: [makeEntry({ workspaceId: "w1" }), makeEntry({ workspaceId: "w2" })],
      toast,
      onArchiveStarted: () => order.push("exit-selection"),
      deps,
    });

    expect(ok).toBe(true);
    expect(errors).toEqual([]);
    expect(order).toEqual([
      "redirect:w1",
      "redirect:w2",
      "exit-selection",
      "archive:w1",
      "archive:w2",
      "purge:w1",
      "purge:w2",
    ]);
    expect(confirmRiskyBulkArchive).not.toHaveBeenCalled();
  });

  it("keeps select mode open when the user cancels a risky worktree confirmation", async () => {
    const client = createFakeClient();
    const { toast, errors } = createFakeToast();
    const onArchiveStarted = vi.fn();
    const archiveWorkspace = vi.fn(async () => "archived" as const);
    const confirmRiskyBulkArchive = vi.fn(async () => false);

    const ok = await archiveSelectedWorkspaces({
      workspaces: [
        makeEntry({ workspaceId: "w1", workspaceKind: "worktree", name: "feat-wip" }),
        makeEntry({ workspaceId: "w2", workspaceKind: "local_checkout", name: "main" }),
      ],
      toast,
      onArchiveStarted,
      deps: {
        getClient: () => client,
        readWorktreeRisk: async () => ({ isDirty: true, aheadOfOrigin: 1 }),
        confirmRiskyBulkArchive,
        archiveWorkspace,
        purgeWorkspaceState: vi.fn(),
        redirectActiveWorkspace: vi.fn(),
      },
    });

    expect(ok).toBe(false);
    expect(errors).toEqual([]);
    expect(confirmRiskyBulkArchive).toHaveBeenCalledWith({
      totalCount: 2,
      riskyWorkspaces: [
        {
          workspaceName: "feat-wip",
          diffStat: null,
          isDirty: true,
          aheadOfOrigin: 1,
        },
      ],
    });
    expect(onArchiveStarted).not.toHaveBeenCalled();
    expect(archiveWorkspace).not.toHaveBeenCalled();
  });

  it("shows a disconnect error and aborts before archiving when any host is offline", async () => {
    const { toast, errors } = createFakeToast();
    const onArchiveStarted = vi.fn();

    const ok = await archiveSelectedWorkspaces({
      workspaces: [makeEntry({ workspaceId: "w1" })],
      toast,
      onArchiveStarted,
      deps: {
        getClient: () => null,
        readWorktreeRisk: vi.fn(),
        confirmRiskyBulkArchive: vi.fn(),
        archiveWorkspace: vi.fn(),
        purgeWorkspaceState: vi.fn(),
        redirectActiveWorkspace: vi.fn(),
      },
    });

    expect(ok).toBe(false);
    expect(errors).toEqual(["Host is not connected"]);
    expect(onArchiveStarted).not.toHaveBeenCalled();
  });

  it("reports multi-workspace failures when more than one archive fails", async () => {
    const client = createFakeClient();
    const { toast, errors } = createFakeToast();

    const ok = await archiveSelectedWorkspaces({
      workspaces: [makeEntry({ workspaceId: "w1" }), makeEntry({ workspaceId: "w2" })],
      toast,
      onArchiveStarted: vi.fn(),
      deps: {
        getClient: () => client,
        readWorktreeRisk: vi.fn(),
        confirmRiskyBulkArchive: vi.fn(),
        archiveWorkspace: async ({ workspace }) => {
          throw new Error(`boom ${workspace.workspaceId}`);
        },
        purgeWorkspaceState: vi.fn(),
        redirectActiveWorkspace: vi.fn(),
      },
    });

    expect(ok).toBe(false);
    expect(errors).toEqual(["Failed to archive 2 workspaces"]);
  });

  it("reports the failure error message when one archive fails", async () => {
    const client = createFakeClient();
    const { toast, errors } = createFakeToast();
    const purgeWorkspaceState = vi.fn();

    const ok = await archiveSelectedWorkspaces({
      workspaces: [makeEntry({ workspaceId: "w1" }), makeEntry({ workspaceId: "w2" })],
      toast,
      onArchiveStarted: vi.fn(),
      deps: {
        getClient: () => client,
        readWorktreeRisk: vi.fn(),
        confirmRiskyBulkArchive: vi.fn(),
        archiveWorkspace: async ({ workspace }) => {
          if (workspace.workspaceId === "w2") {
            throw new Error("Host offline");
          }
          return "archived";
        },
        purgeWorkspaceState,
        redirectActiveWorkspace: vi.fn(),
      },
    });

    expect(ok).toBe(false);
    expect(errors).toEqual(["Host offline"]);
    expect(purgeWorkspaceState).toHaveBeenCalledTimes(1);
    expect(purgeWorkspaceState).toHaveBeenCalledWith({ serverId: "srv", workspaceId: "w1" });
  });
});
