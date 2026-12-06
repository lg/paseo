import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type {
  WorkspaceChangeRequestSnoozePayload,
  WorkspaceScheduleSnoozePayload,
} from "@getpaseo/protocol/messages";
import { isWeb } from "@/constants/platform";
import { getIsAppActivelyVisible } from "@/utils/app-visibility";

/**
 * Clears workspace-level attention from a woken timed, PR/MR, or schedule snooze once the user
 * views the workspace while the app is visible. Deduplicates in-flight clears per wake timestamp.
 */
export function useWorkspaceSnoozeAttentionClear(input: {
  workspaceId: string;
  workspace:
    | {
        snoozedUntil?: string | null;
        snoozeRequiresAttention?: boolean;
        changeRequestSnooze?: WorkspaceChangeRequestSnoozePayload | null;
        scheduleSnooze?: WorkspaceScheduleSnoozePayload | null;
      }
    | null
    | undefined;
  client: DaemonClient | null;
  isConnected: boolean;
  isWorkspaceFocused: boolean;
}): void {
  const { workspaceId, workspace, client, isConnected, isWorkspaceFocused } = input;
  const changeRequestSnooze = workspace?.changeRequestSnooze;
  const scheduleSnooze = workspace?.scheduleSnooze;
  const [visibilityRevision, setVisibilityRevision] = useState(0);
  const clearedWakeKeyRef = useRef<string | null>(null);

  let wakeAt: string | null = null;
  if (changeRequestSnooze?.requiresAttention && changeRequestSnooze.wokeAt) {
    wakeAt = changeRequestSnooze.wokeAt;
  } else if (scheduleSnooze?.requiresAttention && scheduleSnooze.wokeAt) {
    wakeAt = scheduleSnooze.wokeAt;
  } else if (workspace?.snoozeRequiresAttention) {
    wakeAt = workspace.snoozedUntil ?? "time-snooze";
  }
  const wakeKey = wakeAt ? `${workspaceId}:${wakeAt}` : null;

  useEffect(() => {
    if (!wakeKey) {
      clearedWakeKeyRef.current = null;
    }
  }, [wakeKey]);

  useEffect(() => {
    if (!wakeKey || !isWorkspaceFocused) return;
    const onVisibilityChange = () => {
      setVisibilityRevision((revision) => revision + 1);
    };
    const appStateSubscription = AppState.addEventListener("change", onVisibilityChange);
    if (isWeb && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
      window.addEventListener("focus", onVisibilityChange);
      window.addEventListener("blur", onVisibilityChange);
      return () => {
        appStateSubscription.remove();
        document.removeEventListener("visibilitychange", onVisibilityChange);
        window.removeEventListener("focus", onVisibilityChange);
        window.removeEventListener("blur", onVisibilityChange);
      };
    }
    return () => {
      appStateSubscription.remove();
    };
  }, [isWorkspaceFocused, wakeKey]);

  useEffect(() => {
    void visibilityRevision;
    if (!wakeKey || !client || !isConnected || !isWorkspaceFocused) return;
    if (!getIsAppActivelyVisible()) return;
    if (clearedWakeKeyRef.current === wakeKey) return;
    clearedWakeKeyRef.current = wakeKey;
    void client.clearWorkspaceAttention(workspaceId).catch(() => {
      if (clearedWakeKeyRef.current === wakeKey) {
        clearedWakeKeyRef.current = null;
      }
    });
  }, [client, isConnected, isWorkspaceFocused, visibilityRevision, wakeKey, workspaceId]);
}
