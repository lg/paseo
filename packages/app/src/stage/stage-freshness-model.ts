import type {
  StageBuild,
  StageFreshnessTargetInput,
  StageFreshnessTargetStatus,
  StageTargetAction,
  StageTargetKind,
} from "@getpaseo/protocol/messages";

export const UI_TARGET_ID = "ui";

export interface StageHostSnapshot {
  serverId: string;
  label: string;
  hostname: string | null;
  stage?: StageBuild;
  supportsStageFreshness: boolean;
}

export function resolveStageControllerServerId(
  hosts: readonly StageHostSnapshot[],
  localDaemonServerId: string | null,
): string | null {
  if (localDaemonServerId) {
    const local = hosts.find(
      (host) => host.serverId === localDaemonServerId && host.supportsStageFreshness,
    );
    if (local) return local.serverId;
  }
  const firstCapable = hosts.find((host) => host.supportsStageFreshness);
  return firstCapable?.serverId ?? null;
}

export function buildStageFreshnessTargetInputs(input: {
  uiKind: Extract<StageTargetKind, "desktop_ui" | "web_ui" | "mobile_ui">;
  uiLabel: string;
  uiBuild: StageBuild;
  hosts: readonly StageHostSnapshot[];
  localDaemonServerId: string | null;
  controllerServerId: string | null;
}): StageFreshnessTargetInput[] {
  const localHostId = input.localDaemonServerId ?? input.controllerServerId;
  const orderedHosts = [...input.hosts].sort((a, b) => {
    const aLocal = a.serverId === localHostId ? 0 : 1;
    const bLocal = b.serverId === localHostId ? 0 : 1;
    return aLocal - bLocal;
  });

  const targets: StageFreshnessTargetInput[] = [
    {
      id: UI_TARGET_ID,
      kind: input.uiKind,
      label: input.uiLabel,
      commit: input.uiBuild.commit ?? null,
      stagedAt: input.uiBuild.stagedAt,
    },
  ];

  for (const host of orderedHosts) {
    targets.push({
      id: host.serverId,
      kind: host.serverId === localHostId ? "local_daemon" : "remote_daemon",
      label: host.label,
      hostname: host.hostname,
      commit: host.stage?.commit ?? null,
      stagedAt: host.stage?.stagedAt ?? null,
    });
  }

  return targets;
}

export function selectStaleStageTargets(
  targets: readonly StageFreshnessTargetStatus[],
): StageFreshnessTargetStatus[] {
  return targets.filter((target) => target.action !== "up_to_date");
}

export function formatTargetActionLabel(action: StageTargetAction, busy: boolean): string | null {
  if (action === "reload") return busy ? "Reloading..." : "Reload";
  if (action === "update_and_reload") return busy ? "Updating..." : "Update and reload";
  return null;
}

export interface StageAllActionPlan {
  label: "Reload all" | "Update and reload all";
  busyLabel: "Reloading all..." | "Updating all...";
  /** Unique `.lg/cli.ts stage` targets to build/install (e.g. `["local", "claws"]`). */
  stageTargets: string[];
  /** Remote daemons that only need a restart (staged remotes restart automatically). */
  remoteReloadServerIds: string[];
  /** Local Mac daemon serverId to restart after any local stage finishes. */
  restartLocalDaemonServerId: string | null;
  /** Whether the running UI needs a reload after daemon updates/restarts finish. */
  reloadUi: boolean;
}

export function planStageAllAction(
  targets: readonly StageFreshnessTargetStatus[],
): StageAllActionPlan | null {
  const actionable = targets.filter(
    (target) => target.action === "reload" || target.action === "update_and_reload",
  );
  if (actionable.length < 2) return null;

  const stageTargetSet = new Set<string>();
  const remoteReloadServerIds: string[] = [];
  let restartLocalDaemonServerId: string | null = null;
  let reloadUi = false;

  for (const target of actionable) {
    if (target.action === "update_and_reload" && target.stageTarget) {
      stageTargetSet.add(target.stageTarget);
    }
    if (target.kind === "local_daemon") {
      restartLocalDaemonServerId = target.id;
    } else if (target.kind === "remote_daemon" && target.action === "reload") {
      remoteReloadServerIds.push(target.id);
    } else if (
      target.kind === "desktop_ui" ||
      target.kind === "web_ui" ||
      target.kind === "mobile_ui"
    ) {
      reloadUi = true;
    }
  }

  const needsUpdate = stageTargetSet.size > 0;
  return {
    label: needsUpdate ? "Update and reload all" : "Reload all",
    busyLabel: needsUpdate ? "Updating all..." : "Reloading all...",
    stageTargets: [...stageTargetSet],
    remoteReloadServerIds,
    restartLocalDaemonServerId,
    reloadUi,
  };
}
