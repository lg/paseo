import type {
  WorkspaceChangeRequestSnoozePayload,
  WorkspaceScheduleSnoozePayload,
} from "@getpaseo/protocol/messages";
import type { WorkspaceDescriptor } from "@/stores/session-store";

type WorkspaceStatus = WorkspaceDescriptor["status"];

const EVENING_HOUR = 18;
const TONIGHT_HOUR = 21;
const MORNING_HOUR = 9;
/** "This evening" and "Tonight" are left out once they are less than this many hours away. */
const LATER_TODAY_LEAD_MS = 60 * 60 * 1000;

export type SnoozePresetKey = "inOneHour" | "thisEvening" | "tonight" | "tomorrow" | "nextWeek";

export interface SnoozePreset {
  key: SnoozePresetKey;
  until: Date;
}

export type WorkspaceSnoozeChoice = Date | { changeRequestUrl: string } | { untilWake: true };

export interface WorkspaceSnoozeChangeRequestOption {
  url: string;
  number: number;
  forge: string;
}

export type WorkspaceSnoozeOption =
  | {
      kind: "schedule";
      key: "untilScheduledUpdate";
      choice: { untilWake: true };
    }
  | {
      kind: "changeRequest";
      key: "untilPrUpdate";
      choice: { changeRequestUrl: string };
      changeRequest: WorkspaceSnoozeChangeRequestOption;
    }
  | {
      kind: "preset";
      key: SnoozePresetKey;
      choice: Date;
      until: Date;
    };

export interface BuildWorkspaceSnoozeOptionsInput {
  now: Date;
  supportsSnoozeSchedule: boolean;
  supportsSnoozeChangeRequest: boolean;
  hasActiveScheduledTask: boolean;
  isWaitingOnSchedule?: boolean;
  isWaitingOnChangeRequest?: boolean;
  prHint?: {
    state: string;
    url: string;
    number: number;
    forge: string;
  } | null;
}

export interface WorkspaceSnoozeWake {
  kind: "time" | "changeRequest" | "schedule";
  wokeAt: Date | null;
  reason: string | null;
}

function parseValidDate(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed) : null;
}

/** A Done or Ready to review unpinned workspace on a host that supports snoozing can be snoozed. */
export function canSnoozeWorkspace(input: {
  supportsSnooze: boolean;
  pinnedAt?: string | null;
  statusBucket: WorkspaceStatus;
}): boolean {
  return (
    input.supportsSnooze &&
    input.pinnedAt == null &&
    (input.statusBucket === "done" || input.statusBucket === "attention")
  );
}

/**
 * Active unacknowledged snooze wake for a workspace in Ready to review, used to surface a wake
 * cue on its sidebar row until opened or marked read.
 */
export function resolveActiveWorkspaceSnoozeWake(workspace: {
  statusBucket: WorkspaceStatus;
  statusEnteredAt?: Date | null;
  snoozedUntil: string | null;
  snoozeRequiresAttention?: boolean;
  changeRequestSnooze?: WorkspaceChangeRequestSnoozePayload | null;
  scheduleSnooze?: WorkspaceScheduleSnoozePayload | null;
}): WorkspaceSnoozeWake | null {
  if (workspace.statusBucket !== "attention") return null;
  if (
    workspace.changeRequestSnooze?.requiresAttention === true &&
    workspace.changeRequestSnooze.wokeAt
  ) {
    return {
      kind: "changeRequest",
      wokeAt: parseValidDate(workspace.changeRequestSnooze.wokeAt),
      reason: workspace.changeRequestSnooze.wakeReason?.trim() || null,
    };
  }
  if (workspace.scheduleSnooze?.requiresAttention === true && workspace.scheduleSnooze.wokeAt) {
    return {
      kind: "schedule",
      wokeAt: parseValidDate(workspace.scheduleSnooze.wokeAt),
      reason: null,
    };
  }
  if (workspace.snoozeRequiresAttention === true) {
    return {
      kind: "time",
      wokeAt: parseValidDate(workspace.snoozedUntil) ?? workspace.statusEnteredAt ?? null,
      reason: null,
    };
  }
  return null;
}

export function isPendingChangeRequestWorkspaceSnooze(
  changeRequestSnooze: WorkspaceChangeRequestSnoozePayload | null | undefined,
): changeRequestSnooze is WorkspaceChangeRequestSnoozePayload {
  return Boolean(changeRequestSnooze && !changeRequestSnooze.wokeAt);
}

export function isPendingScheduleWorkspaceSnooze(
  scheduleSnooze: WorkspaceScheduleSnoozePayload | null | undefined,
): scheduleSnooze is WorkspaceScheduleSnoozePayload {
  return Boolean(scheduleSnooze && !scheduleSnooze.wokeAt);
}

/**
 * A done workspace snoozed until a time still ahead, until a watched PR/MR updates, or until
 * woken by an attached scheduled task. The sidebar lists it under Scheduled instead of Done.
 * Any other status shows as usual: the daemon drops a pending snooze when the workspace leaves
 * Done, and the status gets there first.
 */
export function isWorkspaceSnoozed(
  workspace: {
    statusBucket: WorkspaceStatus;
    snoozedUntil: string | null;
    changeRequestSnooze?: WorkspaceChangeRequestSnoozePayload | null;
    scheduleSnooze?: WorkspaceScheduleSnoozePayload | null;
  },
  now: Date,
): boolean {
  if (workspace.statusBucket !== "done") return false;
  if (isPendingChangeRequestWorkspaceSnooze(workspace.changeRequestSnooze)) {
    return true;
  }
  if (isPendingScheduleWorkspaceSnooze(workspace.scheduleSnooze)) {
    return true;
  }
  if (!workspace.snoozedUntil) return false;
  return Date.parse(workspace.snoozedUntil) > now.getTime();
}

/**
 * When a workspace entered its status, for sorting. A done workspace whose snooze has passed
 * re-entered Done when it woke, so it sorts to the top as if it had just finished.
 */
export function resolveSnoozedStatusEnteredAt(input: {
  status: WorkspaceStatus;
  enteredAt: Date | null;
  snoozedUntil: string | null;
  changeRequestSnooze?: WorkspaceChangeRequestSnoozePayload | null;
  scheduleSnooze?: WorkspaceScheduleSnoozePayload | null;
}): Date | null {
  if (input.status !== "done") return input.enteredAt;
  const rawWake =
    input.scheduleSnooze?.wokeAt ?? input.changeRequestSnooze?.wokeAt ?? input.snoozedUntil;
  if (!rawWake) return input.enteredAt;
  const wokeAt = Date.parse(rawWake);
  if (!Number.isFinite(wokeAt)) return input.enteredAt;
  if (input.enteredAt && input.enteredAt.getTime() >= wokeAt) return input.enteredAt;
  return new Date(wokeAt);
}

/** The earliest timed snooze still ahead, in epoch ms, so the sidebar can wake it on time. */
export function nextSnoozeWakeTime(
  workspaces: Iterable<{
    statusBucket: WorkspaceStatus;
    snoozedUntil: string | null;
    changeRequestSnooze?: WorkspaceChangeRequestSnoozePayload | null;
    scheduleSnooze?: WorkspaceScheduleSnoozePayload | null;
  }>,
  now: Date,
): number | null {
  let next: number | null = null;
  for (const workspace of workspaces) {
    if (!isWorkspaceSnoozed(workspace, now)) continue;
    if (isPendingChangeRequestWorkspaceSnooze(workspace.changeRequestSnooze)) continue;
    if (isPendingScheduleWorkspaceSnooze(workspace.scheduleSnooze)) continue;
    const until = Date.parse(workspace.snoozedUntil ?? "");
    if (!Number.isFinite(until)) continue;
    if (next === null || until < next) next = until;
  }
  return next;
}

/**
 * The menu's snooze times, in local time: an hour from now, 6 PM today, 9 PM today, 9 AM tomorrow
 * and 9 AM next Monday. The two times later today drop out once they are under an hour away, and
 * next week drops out when tomorrow is already Monday.
 */
export function buildSnoozePresets(now: Date): SnoozePreset[] {
  const inOneHour = new Date(now);
  inOneHour.setSeconds(0, 0);
  inOneHour.setHours(inOneHour.getHours() + 1);

  const thisEvening = atHour(now, 0, EVENING_HOUR);
  const tonight = atHour(now, 0, TONIGHT_HOUR);
  const tomorrow = atHour(now, 1, MORNING_HOUR);
  const daysToMonday = (8 - now.getDay()) % 7 || 7;
  const nextWeek = atHour(now, daysToMonday, MORNING_HOUR);

  const presets: SnoozePreset[] = [{ key: "inOneHour", until: inOneHour }];
  if (thisEvening.getTime() - now.getTime() >= LATER_TODAY_LEAD_MS) {
    presets.push({ key: "thisEvening", until: thisEvening });
  }
  if (tonight.getTime() - now.getTime() >= LATER_TODAY_LEAD_MS) {
    presets.push({ key: "tonight", until: tonight });
  }
  presets.push({ key: "tomorrow", until: tomorrow });
  if (nextWeek.getTime() !== tomorrow.getTime()) {
    presets.push({ key: "nextWeek", until: nextWeek });
  }
  return presets;
}

/**
 * The complete, ordered list of snooze options for a workspace: event-driven options (scheduled
 * update, open PR/MR) followed by local-time presets. Every menu surface renders from this list
 * so platforms cannot drift.
 */
export function buildWorkspaceSnoozeOptions(
  input: BuildWorkspaceSnoozeOptionsInput,
): WorkspaceSnoozeOption[] {
  const options: WorkspaceSnoozeOption[] = [];
  if (input.supportsSnoozeSchedule && input.hasActiveScheduledTask && !input.isWaitingOnSchedule) {
    options.push({
      kind: "schedule",
      key: "untilScheduledUpdate",
      choice: { untilWake: true },
    });
  }
  if (
    input.supportsSnoozeChangeRequest &&
    !input.isWaitingOnChangeRequest &&
    input.prHint?.state === "open"
  ) {
    options.push({
      kind: "changeRequest",
      key: "untilPrUpdate",
      choice: { changeRequestUrl: input.prHint.url },
      changeRequest: {
        url: input.prHint.url,
        number: input.prHint.number,
        forge: input.prHint.forge,
      },
    });
  }
  for (const preset of buildSnoozePresets(input.now)) {
    options.push({
      kind: "preset",
      key: preset.key,
      choice: preset.until,
      until: preset.until,
    });
  }
  return options;
}

function atHour(now: Date, dayOffset: number, hour: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, hour, 0, 0, 0);
}
