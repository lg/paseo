import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  executeStageAllAction,
  executeStageTargetAction,
  useStageFreshnessStore,
} from "./stage-freshness-store";

describe("stage-freshness-store actions", () => {
  beforeEach(() => {
    useStageFreshnessStore.setState({ data: null, busyTargetId: null, error: null });
  });

  it("runs stage update then reloads UI for update_and_reload on desktop_ui", async () => {
    const calls: string[] = [];
    await executeStageTargetAction(
      {
        id: "ui",
        kind: "desktop_ui",
        label: "Window (UI)",
        stageTarget: "local",
        action: "update_and_reload",
        behindCount: 2,
        commits: [],
      },
      {
        controllerClient: {
          runStageUpdate: vi.fn(async ({ targets }) => {
            calls.push(`stage:${targets.join(",")}`);
            return { requestId: "r1", ok: true, error: null, stagedTargets: targets };
          }),
        },
        getClient: () => null,
        reloadUi: async () => {
          calls.push("reloadUi");
        },
        refresh: async () => {
          calls.push("refresh");
        },
      },
    );

    expect(calls).toEqual(["stage:local", "reloadUi"]);
    expect(useStageFreshnessStore.getState().busyTargetId).toBeNull();
    expect(useStageFreshnessStore.getState().error).toBeNull();
  });

  it("runs stage update without double-restarting a remote daemon", async () => {
    const calls: string[] = [];
    await executeStageTargetAction(
      {
        id: "srv-claws",
        kind: "remote_daemon",
        label: "claws",
        stageTarget: "claws",
        action: "update_and_reload",
        behindCount: 3,
        commits: [],
      },
      {
        controllerClient: {
          runStageUpdate: vi.fn(async ({ targets }) => {
            calls.push(`stage:${targets.join(",")}`);
            return { requestId: "r2", ok: true, error: null, stagedTargets: targets };
          }),
        },
        getClient: () => null,
        restartDaemon: async (serverId) => {
          calls.push(`restart:${serverId}`);
        },
        refresh: async () => {
          calls.push("refresh");
        },
      },
    );

    expect(calls).toEqual(["stage:claws", "refresh"]);
  });

  it("orchestrates Update and reload all in order: stage -> remote reloads -> local daemon restart -> UI reload", async () => {
    const calls: string[] = [];
    await executeStageAllAction(
      [
        {
          id: "ui",
          kind: "desktop_ui",
          label: "Window (UI)",
          stageTarget: "local",
          action: "update_and_reload",
          behindCount: 2,
          commits: [],
        },
        {
          id: "srv-mac",
          kind: "local_daemon",
          label: "Mac",
          stageTarget: "local",
          action: "update_and_reload",
          behindCount: 2,
          commits: [],
        },
        {
          id: "srv-claws",
          kind: "remote_daemon",
          label: "claws",
          stageTarget: "claws",
          action: "reload",
          behindCount: 1,
          commits: [],
        },
      ],
      {
        controllerClient: {
          runStageUpdate: vi.fn(async ({ targets }) => {
            calls.push(`stage:${targets.join(",")}`);
            return { requestId: "r3", ok: true, error: null, stagedTargets: targets };
          }),
        },
        getClient: () => null,
        restartDaemon: async (serverId) => {
          calls.push(`restart:${serverId}`);
        },
        reloadUi: async () => {
          calls.push("reloadUi");
        },
        refresh: async () => {
          calls.push("refresh");
        },
      },
    );

    expect(calls).toEqual(["stage:local", "restart:srv-claws", "restart:srv-mac", "reloadUi"]);
  });
});
