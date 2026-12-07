import { create } from "zustand";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type {
  DaemonStageGetFreshnessResponse,
  StageFreshnessTargetInput,
  StageFreshnessTargetStatus,
} from "@getpaseo/protocol/messages";
import { isNative, isWeb } from "@/constants/platform";
import { restartDaemonFromSettings } from "@/screens/settings/daemon-lifecycle";
import { planStageAllAction } from "./stage-freshness-model";

export interface StageFreshnessState {
  data: DaemonStageGetFreshnessResponse["payload"] | null;
  busyTargetId: string | null;
  error: string | null;
}

export const useStageFreshnessStore = create<StageFreshnessState>(() => ({
  data: null,
  busyTargetId: null,
  error: null,
}));

let latestRefreshSeq = 0;

export async function refreshStageFreshness(input: {
  controllerClient: Pick<DaemonClient, "getStageFreshness">;
  targets: StageFreshnessTargetInput[];
  fetch?: boolean;
}): Promise<void> {
  const seq = ++latestRefreshSeq;
  try {
    const response = await input.controllerClient.getStageFreshness({
      targets: input.targets,
      ...(input.fetch !== undefined ? { fetch: input.fetch } : {}),
    });
    if (seq !== latestRefreshSeq) return;
    useStageFreshnessStore.setState({
      data: response.available ? response : null,
      ...(response.error ? { error: response.error } : {}),
    });
  } catch {
    // Transient reconnect or older daemon: keep last known freshness without surfacing noise.
  }
}

export interface NativeUpdatesModule {
  isEnabled: boolean;
  checkForUpdateAsync: () => Promise<{
    isAvailable: boolean;
    isRollBackToEmbedded: boolean;
    reason?: string;
  }>;
  fetchUpdateAsync: () => Promise<{
    isNew: boolean;
    isRollBackToEmbedded: boolean;
  }>;
  reloadAsync: () => Promise<void>;
}

function formatNoNativeUpdateMessage(reason: string | undefined): string {
  if (reason === "updatePreviouslyFailed") {
    return "The latest iOS update previously failed to launch on this device.";
  }
  if (reason === "updateRejectedBySelectionPolicy") {
    return "This device is already running the latest compatible update. If native code changed, connect it and run `bun .lg/cli.ts ios`.";
  }
  return "No compatible iOS update is available. If native code changed, connect the device and run `bun .lg/cli.ts ios`.";
}

export async function reloadNativeUpdates(updates: NativeUpdatesModule): Promise<void> {
  if (!updates.isEnabled) {
    throw new Error("Over-the-air updates are not enabled in this build.");
  }
  const check = await updates.checkForUpdateAsync();
  if (!check.isAvailable && !check.isRollBackToEmbedded) {
    throw new Error(formatNoNativeUpdateMessage(check.reason));
  }
  const fetched = await updates.fetchUpdateAsync();
  if (!fetched.isNew && !fetched.isRollBackToEmbedded) {
    throw new Error("No newer iOS update was downloaded.");
  }
  await updates.reloadAsync();
}

export async function defaultReloadUi(): Promise<void> {
  if (isWeb) {
    window.location.reload();
    return;
  }
  if (isNative) {
    const Updates = await import("expo-updates");
    await reloadNativeUpdates(Updates);
  }
}

async function restartHostDaemon(
  serverId: string,
  getClient: (serverId: string) => DaemonClient | null,
): Promise<void> {
  const client = getClient(serverId);
  if (!client) {
    throw new Error("Host is not connected.");
  }
  await restartDaemonFromSettings(
    serverId,
    `stage_reload_${serverId}`,
    {
      restartServer: (reason, options) => client.restartServer(reason, undefined, options),
      getStatus: async () => {
        const liveClient = getClient(serverId) ?? client;
        return {
          ...(await liveClient.getDaemonStatus()),
          serverId: liveClient.getLastServerInfoMessage()?.serverId ?? "",
          version: liveClient.getLastServerInfoMessage()?.version ?? null,
        };
      },
    },
    { killTerminals: false },
  );
}

export interface StageActionDeps {
  controllerClient: Pick<DaemonClient, "runStageUpdate">;
  getClient: (serverId: string) => DaemonClient | null;
  reloadUi?: () => Promise<void>;
  refresh: () => Promise<void>;
  restartDaemon?: (serverId: string) => Promise<void>;
}

export async function executeStageTargetAction(
  target: StageFreshnessTargetStatus,
  deps: StageActionDeps,
): Promise<void> {
  if (useStageFreshnessStore.getState().busyTargetId !== null) return;
  if (target.action !== "reload" && target.action !== "update_and_reload") return;

  const reloadUi = deps.reloadUi ?? defaultReloadUi;
  const restartDaemon =
    deps.restartDaemon ?? ((serverId: string) => restartHostDaemon(serverId, deps.getClient));

  useStageFreshnessStore.setState({ busyTargetId: target.id, error: null });
  try {
    if (target.action === "update_and_reload") {
      if (!target.stageTarget) {
        throw new Error(`No stage target configured for ${target.label}.`);
      }
      const result = await deps.controllerClient.runStageUpdate({
        targets: [target.stageTarget],
      });
      if (!result.ok) {
        throw new Error(result.error ?? `Failed to update ${target.label}.`);
      }
    }

    if (target.kind === "desktop_ui" || target.kind === "web_ui" || target.kind === "mobile_ui") {
      await reloadUi();
      return;
    }

    // Remote `stage <host>` already restarts the remote daemon during install; only restart on pure reload.
    if (target.kind === "local_daemon" || target.action === "reload") {
      await restartDaemon(target.id);
    }

    await deps.refresh();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    useStageFreshnessStore.setState({ error: message });
  } finally {
    useStageFreshnessStore.setState({ busyTargetId: null });
  }
}

export async function executeStageAllAction(
  targets: readonly StageFreshnessTargetStatus[],
  deps: StageActionDeps,
): Promise<void> {
  if (useStageFreshnessStore.getState().busyTargetId !== null) return;
  const plan = planStageAllAction(targets);
  if (!plan) return;

  const reloadUi = deps.reloadUi ?? defaultReloadUi;
  const restartDaemon =
    deps.restartDaemon ?? ((serverId: string) => restartHostDaemon(serverId, deps.getClient));

  useStageFreshnessStore.setState({ busyTargetId: "all", error: null });
  try {
    if (plan.stageTargets.length > 0) {
      const result = await deps.controllerClient.runStageUpdate({
        targets: plan.stageTargets,
      });
      if (!result.ok) {
        if (result.stagedTargets.length > 0) {
          await deps.refresh();
        }
        throw new Error(result.error ?? "Failed to stage updates.");
      }
    }

    if (plan.remoteReloadServerIds.length > 0) {
      await Promise.all(plan.remoteReloadServerIds.map((serverId) => restartDaemon(serverId)));
    }

    if (plan.restartLocalDaemonServerId) {
      await restartDaemon(plan.restartLocalDaemonServerId);
    }

    if (plan.reloadUi) {
      await reloadUi();
      return;
    }

    await deps.refresh();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    useStageFreshnessStore.setState({ error: message });
  } finally {
    useStageFreshnessStore.setState({ busyTargetId: null });
  }
}
