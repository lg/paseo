import { useEffect } from "react";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import type { ScheduleFormModel, ScheduleFormState } from "./schedule-form-model";

export function useScheduleFormProviderSnapshot(
  model: ScheduleFormModel,
  state: ScheduleFormState,
) {
  const serverId = state.providerSnapshotRequest?.serverId ?? state.selectedServerId;
  const cwd = state.providerSnapshotRequest?.cwd ?? state.workingDir;
  const enabled = state.targetKind === "new-agent" && Boolean(serverId && cwd.trim());
  const { config: daemonConfig } = useDaemonConfig(
    state.targetKind === "new-agent" ? state.selectedServerId : null,
  );
  const hostDefaultModel = daemonConfig?.defaultModel ?? null;
  const snapshot = useProvidersSnapshot(serverId ?? null, {
    cwd,
    enabled,
  });

  useEffect(() => {
    if (state.targetKind !== "new-agent" || !state.selectedServerId || !daemonConfig) {
      return;
    }
    model.applyHostDefaultModel(state.selectedServerId, hostDefaultModel);
  }, [daemonConfig, hostDefaultModel, model, state.selectedServerId, state.targetKind]);

  useEffect(() => {
    if (!enabled || !serverId || !snapshot.entries) {
      return;
    }
    model.applyProviderSnapshot(serverId, { entries: snapshot.entries });
  }, [enabled, model, serverId, snapshot.entries]);

  return snapshot;
}
