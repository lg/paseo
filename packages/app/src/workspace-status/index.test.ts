import { describe, expect, it } from "vitest";
import type { WorkspaceDescriptor } from "@/stores/session-store";
import type { WorkspaceAgentActivity } from "@/utils/workspace-agent-activity";
import { deriveEffectiveWorkspaceStatus } from "./index";

function makeWorkspace(overrides: Partial<WorkspaceDescriptor> = {}): WorkspaceDescriptor {
  return {
    id: "ws-1",
    projectId: "proj-1",
    projectDisplayName: "Project",
    projectCustomName: null,
    projectRootPath: "/repo/project",
    projectKind: "git",
    workspaceDirectory: "/repo/project",
    workspaceKind: "local_checkout",
    name: "Project",
    status: "done",
    statusEnteredAt: new Date("2026-12-05T18:00:00.000Z"),
    archivingAt: null,
    pinnedAt: null,
    snoozedUntil: null,
    snoozeRequiresAttention: false,
    changeRequestSnooze: null,
    scheduleSnooze: {
      snoozedAt: "2026-12-05T18:00:00.000Z",
      wokeAt: null,
      wakeReason: null,
      requiresAttention: false,
      notifiedAt: null,
    },
    scheduledCheckRunning: false,
    labels: [],
    diffStat: null,
    scripts: [],
    gitRuntime: null,
    githubRuntime: null,
    forge: null,
    ...overrides,
  } as WorkspaceDescriptor;
}

describe("deriveEffectiveWorkspaceStatus", () => {
  it("promotes a done workspace to running when its root agent is running normally", () => {
    const enteredAt = new Date("2026-12-05T19:00:00.000Z");
    const activity = new Map<string, WorkspaceAgentActivity>([
      ["ws-1", { agentId: "agent-1", status: "running", enteredAt }],
    ]);

    expect(
      deriveEffectiveWorkspaceStatus({
        serverId: "server-1",
        workspace: makeWorkspace({ scheduledCheckRunning: false }),
        workspaceAgentActivity: activity,
      }),
    ).toEqual({ agentId: "agent-1", status: "running", enteredAt });
  });

  it("keeps a snoozed workspace in done while a quiet scheduled check is running", () => {
    const workspace = makeWorkspace({ scheduledCheckRunning: true });
    const activity = new Map<string, WorkspaceAgentActivity>([
      [
        "ws-1",
        {
          agentId: "agent-1",
          status: "running",
          enteredAt: new Date("2026-12-05T19:00:00.000Z"),
        },
      ],
    ]);

    expect(
      deriveEffectiveWorkspaceStatus({
        serverId: "server-1",
        workspace,
        workspaceAgentActivity: activity,
      }),
    ).toEqual({ status: "done", enteredAt: workspace.statusEnteredAt });
  });

  it("still surfaces needs_input, failed, and attention even while scheduledCheckRunning is set", () => {
    const workspace = makeWorkspace({ scheduledCheckRunning: true });
    for (const status of ["needs_input", "failed", "attention"] as const) {
      const enteredAt = new Date("2026-12-05T19:05:00.000Z");
      const activity = new Map<string, WorkspaceAgentActivity>([
        ["ws-1", { agentId: "agent-1", status, enteredAt }],
      ]);

      expect(
        deriveEffectiveWorkspaceStatus({
          serverId: "server-1",
          workspace,
          workspaceAgentActivity: activity,
        }),
      ).toEqual({ agentId: "agent-1", status, enteredAt });
    }
  });
});
