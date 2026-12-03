import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { AppState, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useShallow } from "zustand/react/shallow";
import { RotateCw } from "lucide-react-native";
import type { StageFreshnessTargetStatus, StageTargetKind } from "@getpaseo/protocol/messages";
import { AdaptiveModalSheet } from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { PressHighlight } from "@/components/ui/press-highlight";
import { getIsElectron, isNative, isWeb } from "@/constants/platform";
import { useLocalDaemonServerId } from "@/hooks/use-is-local-daemon";
import { useHostBadges } from "@/hosts/use-host-badges";
import { getHostRuntimeStore, useHosts } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";
import { STAGE_BUILD } from "./stage-build";
import {
  buildStageFreshnessTargetInputs,
  formatTargetActionLabel,
  planStageAllAction,
  resolveStageControllerServerId,
  selectStaleStageTargets,
  type StageHostSnapshot,
} from "./stage-freshness-model";
import {
  executeStageAllAction,
  executeStageTargetAction,
  refreshStageFreshness,
  useStageFreshnessStore,
} from "./stage-freshness-store";

const REFRESH_INTERVAL_MS = 60_000;
const MAX_VISIBLE_COMMITS = 5;
const SHEET_HEADER = { title: "Out of date" } as const;

const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);
const warningColor = (theme: Theme) => ({ color: theme.colors.statusWarning });

function renderReloadIcon(color: string) {
  return <RotateCw size={12} color={color} />;
}

function resolveUiKind(): Extract<StageTargetKind, "desktop_ui" | "web_ui" | "mobile_ui"> {
  if (getIsElectron()) return "desktop_ui";
  if (isNative) return "mobile_ui";
  return "web_ui";
}

function useStageHostSnapshots(): StageHostSnapshot[] {
  const hosts = useHosts();
  const serverInfoByHost = useSessionStore(
    useShallow((state) => {
      const result: Record<string, (typeof state.sessions)[string]["serverInfo"]> = {};
      for (const host of hosts) {
        result[host.serverId] = state.sessions[host.serverId]?.serverInfo ?? null;
      }
      return result;
    }),
  );

  return useMemo(() => {
    const snapshots: StageHostSnapshot[] = [];
    for (const host of hosts) {
      const serverInfo = serverInfoByHost[host.serverId];
      if (!serverInfo) continue;
      snapshots.push({
        serverId: host.serverId,
        label: host.label,
        hostname: serverInfo.hostname,
        stage: serverInfo.stage,
        supportsStageFreshness: serverInfo.features?.stageFreshness === true,
      });
    }
    return snapshots;
  }, [hosts, serverInfoByHost]);
}

export function OutOfDatePill({ style }: { style?: StyleProp<ViewStyle> }) {
  const hostSnapshots = useStageHostSnapshots();
  const localDaemonServerId = useLocalDaemonServerId();
  const hostBadges = useHostBadges({ enabled: true });

  const controllerServerId = useMemo(
    () => resolveStageControllerServerId(hostSnapshots, localDaemonServerId),
    [hostSnapshots, localDaemonServerId],
  );

  const uiKind = resolveUiKind();
  const uiLabel = isNative ? "Paseo LG" : "Window (UI)";

  const targetInputs = useMemo(
    () =>
      buildStageFreshnessTargetInputs({
        uiKind,
        uiLabel,
        uiBuild: STAGE_BUILD,
        hosts: hostSnapshots,
        localDaemonServerId,
        controllerServerId,
      }),
    [controllerServerId, hostSnapshots, localDaemonServerId, uiKind, uiLabel],
  );

  const targetsFingerprint = useMemo(
    () =>
      targetInputs
        .map((t) => `${t.id}:${t.kind}:${t.commit ?? ""}:${t.stagedAt ?? ""}:${t.hostname ?? ""}`)
        .join("|"),
    [targetInputs],
  );

  const runRefresh = useCallback(
    async (fetchRemote: boolean) => {
      if (!controllerServerId) return;
      const client = getHostRuntimeStore().getClient(controllerServerId);
      if (!client) return;
      await refreshStageFreshness({
        controllerClient: client,
        targets: targetInputs,
        fetch: fetchRemote,
      });
    },
    [controllerServerId, targetInputs],
  );

  // Refresh when targets change, periodically, and when returning to the app.
  useEffect(() => {
    if (!controllerServerId) return;
    void runRefresh(true);

    const timer = setInterval(() => {
      void runRefresh(true);
    }, REFRESH_INTERVAL_MS);

    if (isWeb && typeof window !== "undefined") {
      const handleFocus = () => {
        void runRefresh(true);
      };
      const handleVisibility = () => {
        if (typeof document !== "undefined" && document.visibilityState === "visible") {
          void runRefresh(true);
        }
      };
      window.addEventListener("focus", handleFocus);
      document.addEventListener("visibilitychange", handleVisibility);
      return () => {
        clearInterval(timer);
        window.removeEventListener("focus", handleFocus);
        document.removeEventListener("visibilitychange", handleVisibility);
      };
    }

    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void runRefresh(true);
      }
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [controllerServerId, runRefresh, targetsFingerprint]);

  const data = useStageFreshnessStore((state) => state.data);
  const busyTargetId = useStageFreshnessStore((state) => state.busyTargetId);
  const error = useStageFreshnessStore((state) => state.error);
  const [sheetOpen, setSheetOpen] = useState(false);

  const staleTargets = useMemo(() => selectStaleStageTargets(data?.targets ?? []), [data]);
  const allPlan = useMemo(() => planStageAllAction(staleTargets), [staleTargets]);

  const getDotColor = useCallback(
    (target: StageFreshnessTargetStatus): string | undefined => {
      if (target.kind === "desktop_ui" || target.kind === "web_ui" || target.kind === "mobile_ui") {
        return undefined;
      }
      const badge = hostBadges.get(target.id);
      return badge?.color ?? undefined;
    },
    [hostBadges],
  );

  const handleTargetAction = useCallback(
    (target: StageFreshnessTargetStatus) => {
      if (!controllerServerId) return;
      const runtime = getHostRuntimeStore();
      const controllerClient = runtime.getClient(controllerServerId);
      if (!controllerClient) return;
      void executeStageTargetAction(target, {
        controllerClient,
        getClient: (serverId) => runtime.getClient(serverId),
        refresh: () => runRefresh(false),
      });
    },
    [controllerServerId, runRefresh],
  );

  const handleAllAction = useCallback(() => {
    if (!controllerServerId) return;
    const runtime = getHostRuntimeStore();
    const controllerClient = runtime.getClient(controllerServerId);
    if (!controllerClient) return;
    void executeStageAllAction(staleTargets, {
      controllerClient,
      getClient: (serverId) => runtime.getClient(serverId),
      refresh: () => runRefresh(false),
    });
  }, [controllerServerId, runRefresh, staleTargets]);

  const handleOpenRefresh = useCallback(() => {
    void runRefresh(true);
  }, [runRefresh]);

  const handleOpenSheet = useCallback(() => {
    setSheetOpen(true);
    void runRefresh(true);
  }, [runRefresh]);

  const handleCloseSheet = useCallback(() => {
    setSheetOpen(false);
  }, []);

  if (staleTargets.length === 0) return null;

  const isBusy = busyTargetId !== null;
  const pillContent = (
    <View style={styles.pill} testID="out-of-date-pill">
      {isBusy ? (
        <ThemedLoadingSpinner size={10} uniProps={warningColor} />
      ) : (
        <View style={styles.pillDot} />
      )}
      <Text numberOfLines={1} style={styles.pillText}>
        Out of date
      </Text>
    </View>
  );

  if (isWeb) {
    return (
      <View style={[styles.slot, style]}>
        <HoverCard>
          <HoverCardTrigger
            focusable
            accessibilityLabel={`Out of date: ${staleTargets.length} targets behind`}
            style={styles.trigger}
          >
            {pillContent}
          </HoverCardTrigger>
          <HoverCardContent
            placement="bottom"
            alignment="start"
            testID="out-of-date-card"
            style={styles.card}
          >
            <OutOfDateCardBody
              targets={staleTargets}
              allPlan={allPlan}
              busyTargetId={busyTargetId}
              error={error}
              getDotColor={getDotColor}
              onMountRefresh={handleOpenRefresh}
              onTargetAction={handleTargetAction}
              onAllAction={handleAllAction}
            />
          </HoverCardContent>
        </HoverCard>
      </View>
    );
  }

  return (
    <View style={[styles.slot, style]}>
      <PressHighlight
        accessibilityRole="button"
        accessibilityLabel={`Out of date: ${staleTargets.length} targets behind`}
        onPress={handleOpenSheet}
        highlightStyle={styles.nativePillPressed}
        style={styles.nativeTrigger}
      >
        {pillContent}
      </PressHighlight>
      <AdaptiveModalSheet
        visible={sheetOpen}
        onClose={handleCloseSheet}
        header={SHEET_HEADER}
        testID="out-of-date-sheet"
      >
        <OutOfDateCardBody
          targets={staleTargets}
          allPlan={allPlan}
          busyTargetId={busyTargetId}
          error={error}
          getDotColor={getDotColor}
          onTargetAction={handleTargetAction}
          onAllAction={handleAllAction}
          inSheet
        />
      </AdaptiveModalSheet>
    </View>
  );
}

function TargetSection({
  target,
  dotColor,
  busyTargetId,
  onTargetAction,
}: {
  target: StageFreshnessTargetStatus;
  dotColor: string | undefined;
  busyTargetId: string | null;
  onTargetAction: (target: StageFreshnessTargetStatus) => void;
}) {
  const anyBusy = busyTargetId !== null;
  const targetBusy = busyTargetId === target.id;
  const actionLabel = formatTargetActionLabel(target.action, targetBusy);
  const visibleCommits = target.commits.slice(0, MAX_VISIBLE_COMMITS);
  const remainingCount = Math.max(0, target.behindCount - visibleCommits.length);

  const handlePress = useCallback(() => {
    onTargetAction(target);
  }, [onTargetAction, target]);

  const dotStyle = useMemo(
    () => [styles.targetDot, dotColor ? { backgroundColor: dotColor } : styles.defaultTargetDot],
    [dotColor],
  );

  return (
    <View style={styles.section} testID={`out-of-date-target-${target.id}`}>
      <View style={styles.sectionHeader}>
        <View style={styles.targetTitleRow}>
          <View style={dotStyle} />
          <Text numberOfLines={1} style={styles.targetTitle}>
            {target.label}
          </Text>
          {target.behindCount > 0 ? (
            <Text style={styles.targetCount}>· {target.behindCount} behind</Text>
          ) : null}
        </View>
        {actionLabel ? (
          <Button
            size="sm"
            variant="outline"
            loading={targetBusy}
            disabled={anyBusy && !targetBusy}
            leftIcon={target.action === "reload" ? renderReloadIcon : undefined}
            onPress={handlePress}
            testID={`out-of-date-action-${target.id}`}
          >
            {actionLabel}
          </Button>
        ) : null}
      </View>

      {visibleCommits.length > 0 ? (
        <View style={styles.commitList}>
          {visibleCommits.map((commit) => (
            <View key={commit.sha} style={styles.commitRow}>
              <Text style={styles.commitSha}>{commit.shortSha}</Text>
              <Text numberOfLines={1} ellipsizeMode="tail" style={styles.commitSubject}>
                {commit.subject}
              </Text>
            </View>
          ))}
          {remainingCount > 0 ? (
            <Text style={styles.moreText}>
              +{remainingCount} more {remainingCount === 1 ? "commit" : "commits"}
            </Text>
          ) : null}
        </View>
      ) : (
        <Text style={styles.hintText}>Built before commit tracking</Text>
      )}

      {target.requiresDesktopRelaunch ? (
        <Text style={styles.hintText}>Quit and reopen Paseo to apply desktop changes</Text>
      ) : null}
    </View>
  );
}

function OutOfDateCardBody({
  targets,
  allPlan,
  busyTargetId,
  error,
  getDotColor,
  onMountRefresh,
  onTargetAction,
  onAllAction,
  inSheet = false,
}: {
  targets: readonly StageFreshnessTargetStatus[];
  allPlan: ReturnType<typeof planStageAllAction>;
  busyTargetId: string | null;
  error: string | null;
  getDotColor: (target: StageFreshnessTargetStatus) => string | undefined;
  onMountRefresh?: () => void;
  onTargetAction: (target: StageFreshnessTargetStatus) => void;
  onAllAction: () => void;
  inSheet?: boolean;
}) {
  useEffect(() => {
    onMountRefresh?.();
  }, [onMountRefresh]);

  const anyBusy = busyTargetId !== null;

  return (
    <View style={inSheet ? styles.sheetBody : undefined}>
      {targets.map((target, index) => (
        <Fragment key={target.id}>
          {index > 0 ? <View style={styles.separator} /> : null}
          <TargetSection
            target={target}
            dotColor={getDotColor(target)}
            busyTargetId={busyTargetId}
            onTargetAction={onTargetAction}
          />
        </Fragment>
      ))}

      {allPlan ? (
        <>
          <View style={styles.separator} />
          <View style={styles.footerSection}>
            <Button
              size="sm"
              variant="secondary"
              loading={busyTargetId === "all"}
              disabled={anyBusy && busyTargetId !== "all"}
              onPress={onAllAction}
              style={styles.allButton}
              testID="out-of-date-action-all"
            >
              {busyTargetId === "all" ? allPlan.busyLabel : allPlan.label}
            </Button>
          </View>
        </>
      ) : null}

      {error ? (
        <>
          <View style={styles.separator} />
          <View style={styles.section}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  slot: {
    minWidth: 0,
    flexShrink: 0,
    flexDirection: "row",
  },
  trigger: {
    minWidth: 0,
    flexShrink: 0,
  },
  nativeTrigger: {
    borderRadius: theme.borderRadius.full,
  },
  nativePillPressed: {
    backgroundColor: theme.colors.interactionHighlight,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.statusWarningTint,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  pillDot: {
    width: 6,
    height: 6,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.statusDotWarning,
  },
  pillText: {
    color: theme.colors.statusWarning,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.normal,
  },
  card: {
    width: 364,
    paddingVertical: theme.spacing[1],
  },
  sheetBody: {
    paddingBottom: theme.spacing[2],
  },
  section: {
    gap: theme.spacing[1.5],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
  },
  footerSection: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[2],
  },
  targetTitleRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
  },
  targetDot: {
    width: 7,
    height: 7,
    borderRadius: theme.borderRadius.full,
    flexShrink: 0,
  },
  defaultTargetDot: {
    backgroundColor: theme.colors.accent,
  },
  targetTitle: {
    flexShrink: 1,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
  },
  targetCount: {
    flexShrink: 0,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.normal,
  },
  commitList: {
    gap: theme.spacing[1],
  },
  commitRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: theme.spacing[2],
  },
  commitSha: {
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.code,
    color: theme.colors.foregroundMuted,
    flexShrink: 0,
  },
  commitSubject: {
    flex: 1,
    minWidth: 0,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foreground,
    fontWeight: theme.fontWeight.normal,
  },
  moreText: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  hintText: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  allButton: {
    width: "100%",
  },
  errorText: {
    color: theme.colors.statusDanger,
    fontSize: theme.fontSize.sm,
  },
  separator: {
    height: 1,
    backgroundColor: theme.colors.border,
  },
}));
