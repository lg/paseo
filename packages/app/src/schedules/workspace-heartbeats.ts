import { useMemo } from "react";
import { useSchedules, type AggregatedSchedule } from "@/hooks/use-schedules";
import { useSessionStore, type SessionState } from "@/stores/session-store";
import { normalizeWorkspaceOpaqueId } from "@/utils/workspace-identity";

function isLiveSchedule(schedule: AggregatedSchedule, nowMs: number): boolean {
  if (schedule.status === "completed") return false;
  if (!schedule.expiresAt) return true;
  const expiresAt = Date.parse(schedule.expiresAt);
  return !Number.isFinite(expiresAt) || expiresAt > nowMs;
}

function compareHeartbeats(left: AggregatedSchedule, right: AggregatedSchedule): number {
  const leftPaused = left.status === "paused";
  const rightPaused = right.status === "paused";
  if (leftPaused !== rightPaused) return leftPaused ? 1 : -1;
  const leftTime = left.nextRunAt ? Date.parse(left.nextRunAt) : Number.POSITIVE_INFINITY;
  const rightTime = right.nextRunAt ? Date.parse(right.nextRunAt) : Number.POSITIVE_INFINITY;
  if (leftTime !== rightTime) return leftTime - rightTime;
  return left.id.localeCompare(right.id);
}

/**
 * Resolves the owning workspace ID of an agent-targeted schedule (heartbeat), or null when the
 * target is a new-agent schedule or its agent/workspace is unavailable.
 */
export function resolveHeartbeatWorkspaceId(
  sessions: Record<string, SessionState | undefined>,
  schedule: AggregatedSchedule,
): string | null {
  if (schedule.target.type !== "agent") return null;
  const session = sessions[schedule.serverId];
  if (!session) return null;
  const workspaceId =
    normalizeWorkspaceOpaqueId(session.agents.get(schedule.target.agentId)?.workspaceId) ??
    normalizeWorkspaceOpaqueId(session.agentDetails.get(schedule.target.agentId)?.workspaceId);
  if (!workspaceId || !session.workspaces.has(workspaceId)) return null;
  return workspaceId;
}

/**
 * Groups live (active or paused, non-expired) heartbeats by `${serverId}:${workspaceId}` so each
 * workspace row can display and control its own scheduled tasks without duplicating them as
 * top-level rows in Scheduled.
 */
export function groupHeartbeatsByWorkspaceKey(
  schedules: readonly AggregatedSchedule[],
  sessions: Record<string, SessionState | undefined>,
  now: Date = new Date(),
): Map<string, AggregatedSchedule[]> {
  const nowMs = now.getTime();
  const grouped = new Map<string, AggregatedSchedule[]>();
  for (const schedule of schedules) {
    if (schedule.target.type !== "agent" || !isLiveSchedule(schedule, nowMs)) continue;
    const workspaceId = resolveHeartbeatWorkspaceId(sessions, schedule);
    if (!workspaceId) continue;
    const key = `${schedule.serverId}:${workspaceId}`;
    const list = grouped.get(key) ?? [];
    list.push(schedule);
    grouped.set(key, list);
  }
  for (const list of grouped.values()) {
    list.sort(compareHeartbeats);
  }
  return grouped;
}

/**
 * Returns live (active or paused, non-expired) heartbeats attached to any agent inside the given
 * workspace, soonest active first.
 */
export function useWorkspaceHeartbeats(
  serverId: string,
  workspaceId: string,
): AggregatedSchedule[] {
  const { loadState } = useSchedules();
  const agents = useSessionStore((state) => state.sessions[serverId]?.agents);
  const agentDetails = useSessionStore((state) => state.sessions[serverId]?.agentDetails);
  const normalizedWorkspaceId = normalizeWorkspaceOpaqueId(workspaceId);

  return useMemo(() => {
    if (loadState.status !== "loaded" || !normalizedWorkspaceId) return EMPTY_HEARTBEATS;
    const nowMs = Date.now();
    const matched: AggregatedSchedule[] = [];
    for (const schedule of loadState.data) {
      if (schedule.serverId !== serverId || schedule.target.type !== "agent") continue;
      if (!isLiveSchedule(schedule, nowMs)) continue;
      const agentWorkspaceId =
        normalizeWorkspaceOpaqueId(agents?.get(schedule.target.agentId)?.workspaceId) ??
        normalizeWorkspaceOpaqueId(agentDetails?.get(schedule.target.agentId)?.workspaceId);
      if (agentWorkspaceId !== normalizedWorkspaceId) continue;
      matched.push(schedule);
    }
    if (matched.length === 0) return EMPTY_HEARTBEATS;
    matched.sort(compareHeartbeats);
    return matched;
  }, [agentDetails, agents, loadState, normalizedWorkspaceId, serverId]);
}

/**
 * Returns live (active or paused, non-expired) heartbeats attached directly to one agent.
 */
export function useAgentHeartbeats(serverId: string, agentId: string): AggregatedSchedule[] {
  const { loadState } = useSchedules();
  return useMemo(() => {
    if (loadState.status !== "loaded") return EMPTY_HEARTBEATS;
    const nowMs = Date.now();
    const matched = loadState.data.filter(
      (schedule) =>
        schedule.serverId === serverId &&
        schedule.target.type === "agent" &&
        schedule.target.agentId === agentId &&
        isLiveSchedule(schedule, nowMs),
    );
    if (matched.length === 0) return EMPTY_HEARTBEATS;
    matched.sort(compareHeartbeats);
    return matched;
  }, [agentId, loadState, serverId]);
}

const EMPTY_HEARTBEATS: AggregatedSchedule[] = [];
