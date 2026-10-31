import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { ActivityIndicator, Text } from "react-native";
import { useTranslation } from "react-i18next";
import { Clock } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { AgentBackgroundTask } from "@getpaseo/protocol/messages";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { composerPillStyles } from "@/composer/pill-styles";
import { useHostFeature } from "@/runtime/host-features";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useSessionStore, type SessionState } from "@/stores/session-store";
import type { SubagentRow } from "@/subagents";
import type { Theme } from "@/styles/theme";

/** A foreground tool call counts as long-running, and earns an estimate, after this long. */
const LONG_RUNNING_COMMAND_MS = 15_000;
/** How long the clock shows before the first estimate is asked for. */
const FIRST_ESTIMATE_DELAY_MS = 1_000;
const REFRESH_ESTIMATE_MS = 60_000;
/** Only the newest stream items can be the command in flight. */
const RUNNING_TOOL_SCAN_LIMIT = 20;
const ICON_SIZE = 14;

const ThemedClock = withUnistyles(Clock);
const ThemedActivityIndicator = withUnistyles(ActivityIndicator);
const mutedColor = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

interface Estimate {
  percent: number;
  summary: string | null;
}

type EstimateState =
  | { status: "waiting" }
  | { status: "loading"; previous: Estimate | null }
  | { status: "ready"; estimate: Estimate }
  | { status: "failed"; error: string };

function selectRunningToolStartedAt(
  session: SessionState | undefined,
  agentId: string,
): number | null {
  if (!session) return null;
  const agent = session.agents.get(agentId) ?? session.agentDetails.get(agentId);
  if (agent?.status !== "running") return null;
  const items = [
    ...(session.agentStreamTail.get(agentId) ?? []),
    ...(session.agentStreamHead.get(agentId) ?? []),
  ].slice(-RUNNING_TOOL_SCAN_LIMIT);
  const running = items.findLast(
    (item) =>
      item.kind === "tool_call" &&
      item.payload.source === "agent" &&
      item.payload.data.status === "running",
  );
  return running ? running.timestamp.getTime() : null;
}

function useHasLongRunningCommand(serverId: string, agentId: string): boolean {
  const startedAt = useSessionStore((state) =>
    selectRunningToolStartedAt(state.sessions[serverId], agentId),
  );
  const [isLong, setIsLong] = useState(false);
  useEffect(() => {
    if (startedAt === null) {
      setIsLong(false);
      return;
    }
    const remaining = startedAt + LONG_RUNNING_COMMAND_MS - Date.now();
    setIsLong(remaining <= 0);
    if (remaining <= 0) return;
    const timer = setTimeout(() => setIsLong(true), remaining);
    return () => clearTimeout(timer);
  }, [startedAt]);
  return isLong;
}

/**
 * Whether the agent has work worth estimating: background jobs, running subagents, or a command
 * that has been running for a while.
 */
export function useAgentProgressEstimateActive({
  serverId,
  agentId,
  backgroundTasks,
  subagentRows,
}: {
  serverId: string;
  agentId: string;
  backgroundTasks: readonly AgentBackgroundTask[] | undefined;
  subagentRows: readonly SubagentRow[];
}): boolean {
  const supported = useHostFeature(serverId, "agentProgressEstimate");
  const hasLongRunningCommand = useHasLongRunningCommand(serverId, agentId);
  return (
    supported &&
    (Boolean(backgroundTasks?.length) ||
      subagentRows.some((row) => row.status === "running") ||
      hasLongRunningCommand)
  );
}

function useProgressEstimate(serverId: string, agentId: string, active: boolean) {
  const [state, setState] = useState<EstimateState>({ status: "waiting" });
  // Bumped on every request and on deactivation, so a late answer never overwrites newer state.
  const requestSeq = useRef(0);

  const estimate = useCallback(async () => {
    const client = getHostRuntimeStore().getClient(serverId);
    if (!client) {
      setState({ status: "failed", error: "Host disconnected" });
      return;
    }
    requestSeq.current += 1;
    const seq = requestSeq.current;
    setState((current) => ({
      status: "loading",
      previous: current.status === "ready" ? current.estimate : null,
    }));
    let next: EstimateState;
    try {
      const result = await client.estimateAgentProgress(agentId);
      next =
        result.percent === null
          ? { status: "failed", error: "No estimate" }
          : { status: "ready", estimate: { percent: result.percent, summary: result.summary } };
    } catch (error) {
      next = { status: "failed", error: error instanceof Error ? error.message : String(error) };
    }
    if (seq === requestSeq.current) setState(next);
  }, [agentId, serverId]);

  useEffect(() => {
    if (!active) {
      requestSeq.current += 1;
      setState((current) => (current.status === "waiting" ? current : { status: "waiting" }));
      return;
    }
    if (state.status === "loading") return;
    const delay = state.status === "waiting" ? FIRST_ESTIMATE_DELAY_MS : REFRESH_ESTIMATE_MS;
    const timer = setTimeout(() => void estimate(), delay);
    return () => clearTimeout(timer);
  }, [active, estimate, state.status]);

  return { state, estimate };
}

function shownEstimate(state: EstimateState): Estimate | null {
  if (state.status === "ready") return state.estimate;
  if (state.status === "loading") return state.previous;
  return null;
}

/**
 * The estimated completion of the agent's running work. Starts as a clock, spins while the
 * daemon's metadata model reads the agent's recent activity, then shows the percentage. It
 * re-estimates every minute, and a press asks again right away.
 */
export const AgentProgressEstimatePill = memo(function AgentProgressEstimatePill({
  serverId,
  agentId,
  active,
}: {
  serverId: string;
  agentId: string;
  active: boolean;
}): ReactElement | null {
  const { t } = useTranslation();
  const { state, estimate } = useProgressEstimate(serverId, agentId, active);
  const [isHovered, setIsHovered] = useState(false);
  const handleHoverIn = useCallback(() => setIsHovered(true), []);
  const handleHoverOut = useCallback(() => setIsHovered(false), []);
  const handlePress = useCallback(() => {
    if (state.status !== "loading") void estimate();
  }, [estimate, state.status]);
  const bodyStyle = useMemo(
    () => [composerPillStyles.body, isHovered && composerPillStyles.bodyActive],
    [isHovered],
  );
  if (!active) return null;

  const shown = shownEstimate(state);
  const tooltip =
    state.status === "failed"
      ? t("progressEstimate.failed", { error: state.error })
      : (shown?.summary ?? t("progressEstimate.estimating"));

  return (
    <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger
        testID="composer-progress-estimate-pill"
        accessibilityRole="button"
        accessibilityLabel={
          shown ? t("progressEstimate.label", { percent: shown.percent }) : tooltip
        }
        onPress={handlePress}
        onHoverIn={handleHoverIn}
        onHoverOut={handleHoverOut}
        style={bodyStyle}
      >
        {state.status === "loading" ? (
          <ThemedActivityIndicator size="small" uniProps={mutedColor} style={styles.icon} />
        ) : null}
        {state.status === "waiting" || state.status === "failed" ? (
          <ThemedClock size={ICON_SIZE} uniProps={mutedColor} />
        ) : null}
        {shown ? <Text style={composerPillStyles.label}>{`${shown.percent}%`}</Text> : null}
      </TooltipTrigger>
      <TooltipContent side="top" align="start" offset={8}>
        <Text style={styles.tooltipText}>{tooltip}</Text>
      </TooltipContent>
    </Tooltip>
  );
});

const styles = StyleSheet.create((theme) => ({
  icon: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    transform: [{ scale: 0.7 }],
  },
  tooltipText: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foreground,
    maxWidth: 360,
  },
}));
