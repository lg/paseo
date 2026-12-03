import { describe, expect, it } from "vitest";
import {
  buildStageFreshnessTargetInputs,
  formatTargetActionLabel,
  planStageAllAction,
  resolveStageControllerServerId,
  selectStaleStageTargets,
  UI_TARGET_ID,
} from "./stage-freshness-model";

describe("stage-freshness-model", () => {
  it("picks the local daemon as stage controller when capable, else the first capable host", () => {
    const hosts = [
      { serverId: "srv-claws", label: "claws", hostname: "claws", supportsStageFreshness: false },
      { serverId: "srv-mac", label: "Mac", hostname: "mac", supportsStageFreshness: true },
    ];
    expect(resolveStageControllerServerId(hosts, "srv-mac")).toBe("srv-mac");
    expect(resolveStageControllerServerId(hosts, null)).toBe("srv-mac");
    expect(resolveStageControllerServerId([hosts[0]!], null)).toBeNull();
  });

  it("orders UI first, then local daemon, then remote daemons", () => {
    const targets = buildStageFreshnessTargetInputs({
      uiKind: "desktop_ui",
      uiLabel: "Window (UI)",
      uiBuild: { label: null, stagedAt: "2026-12-02T00:00:00Z", commit: "aaa1111" },
      hosts: [
        {
          serverId: "srv-claws",
          label: "claws",
          hostname: "claws.local",
          stage: { label: null, stagedAt: "2026-12-01T00:00:00Z", commit: "bbb2222" },
          supportsStageFreshness: false,
        },
        {
          serverId: "srv-mac",
          label: "Mac",
          hostname: "mac.local",
          stage: { label: null, stagedAt: "2026-12-02T00:00:00Z", commit: "ccc3333" },
          supportsStageFreshness: true,
        },
      ],
      localDaemonServerId: "srv-mac",
      controllerServerId: "srv-mac",
    });

    expect(targets.map((t) => [t.id, t.kind])).toEqual([
      [UI_TARGET_ID, "desktop_ui"],
      ["srv-mac", "local_daemon"],
      ["srv-claws", "remote_daemon"],
    ]);
  });

  it("formats reload and update_and_reload button labels", () => {
    expect(formatTargetActionLabel("reload", false)).toBe("Reload");
    expect(formatTargetActionLabel("reload", true)).toBe("Reloading...");
    expect(formatTargetActionLabel("update_and_reload", false)).toBe("Update and reload");
    expect(formatTargetActionLabel("update_and_reload", true)).toBe("Updating...");
    expect(formatTargetActionLabel("up_to_date", false)).toBeNull();
    expect(formatTargetActionLabel("unknown", false)).toBeNull();
  });

  it("plans Reload all when every stale target is already installed on disk", () => {
    const plan = planStageAllAction([
      {
        id: UI_TARGET_ID,
        kind: "desktop_ui",
        label: "Window (UI)",
        stageTarget: "local",
        action: "reload",
        behindCount: 2,
        commits: [],
      },
      {
        id: "srv-mac",
        kind: "local_daemon",
        label: "Mac",
        stageTarget: "local",
        action: "reload",
        behindCount: 1,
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
    ]);

    expect(plan).toEqual({
      label: "Reload all",
      busyLabel: "Reloading all...",
      stageTargets: [],
      remoteReloadServerIds: ["srv-claws"],
      restartLocalDaemonServerId: "srv-mac",
      reloadUi: true,
    });
  });

  it("plans Update and reload all and skips explicit restart for remotes being staged", () => {
    const plan = planStageAllAction([
      {
        id: UI_TARGET_ID,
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
        action: "update_and_reload",
        behindCount: 3,
        commits: [],
      },
    ]);

    expect(plan).toEqual({
      label: "Update and reload all",
      busyLabel: "Updating all...",
      stageTargets: ["local", "claws"],
      remoteReloadServerIds: [],
      restartLocalDaemonServerId: "srv-mac",
      reloadUi: true,
    });
  });

  it("returns null for the all-action plan when fewer than 2 targets are actionable", () => {
    const stale = selectStaleStageTargets([
      {
        id: UI_TARGET_ID,
        kind: "desktop_ui",
        label: "Window (UI)",
        stageTarget: "local",
        action: "reload",
        behindCount: 1,
        commits: [],
      },
      {
        id: "srv-mac",
        kind: "local_daemon",
        label: "Mac",
        stageTarget: "local",
        action: "up_to_date",
        behindCount: 0,
        commits: [],
      },
    ]);
    expect(stale).toHaveLength(1);
    expect(planStageAllAction(stale)).toBeNull();
  });
});
