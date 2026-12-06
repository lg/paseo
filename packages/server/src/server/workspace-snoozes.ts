import type pino from "pino";
import type { ChangeRequestRouter } from "../services/change-request-router.js";
import type {
  ChangeRequestSnapshot,
  ChangeRequestStatus,
} from "../services/change-request-source.js";
import type { WorkspaceGitRuntimeSnapshot } from "./workspace-git-service.js";
import {
  isPendingChangeRequestSnooze,
  isPendingScheduleSnooze,
  isPendingTimeSnooze,
  type PersistedWorkspaceRecord,
  type WorkspaceChangeRequestSnooze,
  type WorkspaceRegistry,
} from "./workspace-registry.js";

const SNOOZE_CHECK_INTERVAL_MS = 15_000;

export interface WorkspaceSnoozesDeps {
  registry: Pick<WorkspaceRegistry, "listAll" | "get" | "update" | "subscribeToMutations">;
  /** Whether something moved the workspace out of Done: an agent working, waiting, failed or unread, or a working terminal. */
  hasLeftDone(workspaceId: string): Promise<boolean>;
  /** Calls back whenever activity that `hasLeftDone` reads may have changed. */
  subscribeToActivity(onChange: () => void): () => void;
  /** Sends the wake notification. Called once per snooze, after `notifiedAt` is stored. */
  notify(workspace: PersistedWorkspaceRecord, reason?: string | null): void;
  /** Routes change-request URLs to forge pollers for indefinite PR-update snoozes. */
  changeRequestRouter?: ChangeRequestRouter | null;
  logger: pino.Logger;
  now?: () => Date;
  intervalMs?: number;
}

export interface ChangeRequestSnoozeEvaluation {
  wake: boolean;
  reason: string | null;
  status: ChangeRequestStatus;
  seenActivity: string[];
}

function isChangesRequested(decision: string | null | undefined): boolean {
  return decision?.trim().toUpperCase() === "CHANGES_REQUESTED";
}

function describeNewActivityReason(
  activities: ReadonlyArray<ChangeRequestSnapshot["activity"][number]>,
): string | null {
  if (activities.length === 0) return null;
  if (activities.some((item) => item.kind === "approval" && item.approvalAction === "unapproved")) {
    return "Approval removed";
  }
  if (activities.some((item) => item.kind === "approval")) return "Approved";
  if (activities.some((item) => item.kind === "review")) return "New review";
  return "New comment";
}

function isActionableSnoozeActivity(item: ChangeRequestSnapshot["activity"][number]): boolean {
  if (item.isBot || item.isViewer) return false;
  if (item.kind === "approval" && item.approvalAction === "reset") return false;
  return true;
}

function selectNewActivities(
  activity: ChangeRequestSnapshot["activity"],
  seenActivity: readonly string[] | null,
  seen: ReadonlySet<string>,
  snoozedAt: string | null | undefined,
): ChangeRequestSnapshot["activity"] {
  if (seenActivity !== null) {
    return activity.filter((item) => !seen.has(item.id));
  }
  const snoozedAtMs = snoozedAt ? Date.parse(snoozedAt) : Number.NaN;
  if (!Number.isFinite(snoozedAtMs)) return [];
  return activity.filter((item) => {
    if (!item.createdAt) return false;
    const itemMs = Date.parse(item.createdAt);
    return Number.isFinite(itemMs) && itemMs > snoozedAtMs;
  });
}

function matchesChangeRequestSnooze(
  record: PersistedWorkspaceRecord,
  url: string,
  createdAt: string,
): boolean {
  const snooze = record.changeRequestSnooze;
  return (
    snooze !== null &&
    snooze.url === url &&
    snooze.createdAt === createdAt &&
    snooze.wokeAt === null
  );
}

function mapRuntimeCheckState(
  status: "success" | "failure" | "pending" | "skipped" | "cancelled",
): ChangeRequestStatus["checks"][number]["state"] {
  if (status === "success") return "passed";
  if (status === "failure") return "failed";
  if (status === "pending") return "pending";
  return "neutral";
}

function mapRuntimeChecksState(
  status: "none" | "pending" | "success" | "failure" | undefined,
): ChangeRequestStatus["checksState"] {
  if (status === "success") return "passed";
  if (status === "failure") return "failed";
  if (status === "pending") return "pending";
  return "neutral";
}

function mapRuntimeReviewDecision(
  decision: "approved" | "changes_requested" | "pending" | null | undefined,
): string | null {
  if (decision === "changes_requested") return "CHANGES_REQUESTED";
  if (decision === "approved") return "APPROVED";
  if (decision === "pending") return "REVIEW_REQUIRED";
  return null;
}

/**
 * Seeds a PR snooze baseline from the workspace's cached forge status at snooze time so check
 * failures or review decisions that arrive before the first live poll still wake immediately.
 */
export function buildInitialChangeRequestSnoozeBaseline(input: {
  pullRequest: WorkspaceGitRuntimeSnapshot["forge"]["pullRequest"] | null | undefined;
  resolvedUrl: string;
  canonicalizeUrl?: (url: string) => string;
}): ChangeRequestStatus | null {
  const { pullRequest, resolvedUrl, canonicalizeUrl } = input;
  if (!pullRequest || !pullRequest.headSha) return null;
  let candidateUrl = pullRequest.url.trim();
  if (canonicalizeUrl) {
    try {
      candidateUrl = canonicalizeUrl(candidateUrl);
    } catch {
      return null;
    }
  }
  if (candidateUrl.toLowerCase() !== resolvedUrl.toLowerCase()) return null;

  const rawState = pullRequest.state.trim().toLowerCase();
  let state: ChangeRequestStatus["state"] = "open";
  if (pullRequest.isMerged || rawState === "merged") {
    state = "merged";
  } else if (rawState === "closed") {
    state = "closed";
  }
  const checks: ChangeRequestStatus["checks"] = [];
  for (const check of pullRequest.checks ?? []) {
    // Runtime PR facts do not carry forge check IDs; empty ID signals name-based matching on the
    // first live poll until real check IDs replace the baseline.
    const entry: ChangeRequestStatus["checks"][number] = {
      id: "",
      name: check.name,
      state: mapRuntimeCheckState(check.status),
    };
    if (check.url && /^https?:\/\//i.test(check.url)) {
      entry.url = check.url;
    }
    checks.push(entry);
  }

  return {
    state,
    headSha: pullRequest.headSha,
    checksState: mapRuntimeChecksState(pullRequest.checksStatus),
    checks,
    reviewDecision: mapRuntimeReviewDecision(pullRequest.reviewDecision),
  };
}

function hasNewFailedCheckSinceBaseline(
  baseline: ChangeRequestStatus,
  next: ChangeRequestSnapshot,
): boolean {
  const sameHead = next.headSha === baseline.headSha;
  if (next.checks.length === 0) {
    return next.checksState === "failed" && (baseline.checksState !== "failed" || !sameHead);
  }
  // When seeded from a runtime summary that had no individual check rows, avoid falsely waking on
  // already-failed checks for the same commit on the first live poll.
  if (baseline.checks.length === 0 && sameHead && baseline.checksState === "failed") {
    return false;
  }
  const previousFailedIds = new Set(
    baseline.checks
      .filter((check) => check.state === "failed" && check.id.length > 0)
      .map((check) => check.id),
  );
  const previousFailedNames = new Set(
    baseline.checks
      .filter((check) => check.state === "failed" && check.id.length === 0)
      .map((check) => check.name),
  );
  return next.checks.some(
    (check) =>
      check.state === "failed" &&
      (!sameHead || (!previousFailedIds.has(check.id) && !previousFailedNames.has(check.name))),
  );
}

/**
 * Decides whether a change request snapshot should wake a PR-snoozed workspace.
 *
 * Wakes on actionable changes: merge, close, newly failed checks, changes requested, or new
 * comments/reviews/approvals from other humans (excluding bots and self-authored activity).
 * Explicitly ignores non-actionable transitions like checks moving from running/pending to passed
 * so snoozing a PR while CI runs does not bounce it back.
 */
export function evaluateChangeRequestSnoozeUpdate(
  baseline: ChangeRequestStatus | null,
  seenActivity: readonly string[] | null,
  next: ChangeRequestSnapshot,
  options?: { snoozedAt?: string | null },
): ChangeRequestSnoozeEvaluation {
  const { activity, ...status } = next;
  const seen = new Set(seenActivity ?? []);
  const newActivities = selectNewActivities(activity, seenActivity, seen, options?.snoozedAt);
  for (const item of activity) {
    seen.add(item.id);
  }
  const nextSeenActivity = [...seen];

  if (next.state === "merged") {
    return { wake: true, reason: "PR merged", status, seenActivity: nextSeenActivity };
  }
  if (next.state === "closed") {
    return { wake: true, reason: "PR closed", status, seenActivity: nextSeenActivity };
  }

  if (baseline !== null) {
    if (isChangesRequested(next.reviewDecision) && !isChangesRequested(baseline.reviewDecision)) {
      return { wake: true, reason: "Changes requested", status, seenActivity: nextSeenActivity };
    }

    if (hasNewFailedCheckSinceBaseline(baseline, next)) {
      return { wake: true, reason: "Checks failed", status, seenActivity: nextSeenActivity };
    }
  }

  const actionableActivities = newActivities.filter(isActionableSnoozeActivity);
  const activityReason = describeNewActivityReason(actionableActivities);
  if (activityReason) {
    return { wake: true, reason: activityReason, status, seenActivity: nextSeenActivity };
  }

  return { wake: false, reason: null, status, seenActivity: nextSeenActivity };
}

interface ActiveChangeRequestObservation {
  forge: string;
  url: string;
  createdAt: string;
  knownActivity: ReadonlySet<string>;
  release: () => void;
}

/**
 * Wakes snoozed workspaces.
 *
 * A timed snooze is pending until its time passes. When it comes due, this stamps `notifiedAt` and
 * `requiresAttention: true` and sends one notification, moving the workspace into Ready to review
 * until opened or marked read. Storing first means a restart never sends it twice, and a snooze
 * that came due while the daemon was down still notifies.
 *
 * A change-request snooze stays pending indefinitely until the watched PR/MR has an actionable
 * update (merged, closed, failed checks, changes requested, or new comments/reviews). Waking it
 * stamps `wokeAt`, `wakeReason`, `requiresAttention: true`, and `notifiedAt`, moving the workspace
 * into Ready to review until opened or marked read.
 *
 * A pending snooze is dropped when the workspace leaves Done, so messaging a snoozed workspace or a
 * schedule starting an agent in it brings it back for good. Activity is only watched while a
 * snooze is pending. Checks run one at a time, so the timer, registry writes, activity changes and
 * PR snapshots never write the same record at once.
 */
export class WorkspaceSnoozes {
  private readonly now: () => Date;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextWakeTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private unsubscribeActivity: (() => void) | null = null;
  private unsubscribeRegistry: (() => void) | null = null;
  private readonly changeRequestObservations = new Map<string, ActiveChangeRequestObservation>();
  private readonly warnedMissingForgeWorkspaces = new Set<string>();
  private tail: Promise<void> = Promise.resolve();
  private queuedCheck: Promise<void> | null = null;

  constructor(private readonly deps: WorkspaceSnoozesDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  start(): void {
    if (this.timer) return;
    this.stopped = false;
    // Not awaited: the registry waits on its listeners, and a check writes to the registry.
    this.unsubscribeRegistry =
      this.deps.registry.subscribeToMutations?.((mutation) => {
        const workspace = mutation.workspace;
        const observed = this.changeRequestObservations.get(mutation.workspaceId);
        const hasPendingTime = isPendingTimeSnooze(workspace?.snooze);
        const hasPendingSchedule = isPendingScheduleSnooze(workspace?.scheduleSnooze);
        const pendingPr = workspace?.changeRequestSnooze;
        const needsPrCheck =
          isPendingChangeRequestSnooze(pendingPr) &&
          (!observed ||
            observed.url !== pendingPr.url ||
            observed.createdAt !== pendingPr.createdAt);
        const observedRemovedOrChanged =
          observed !== undefined &&
          (!workspace ||
            workspace.archivedAt !== null ||
            !matchesChangeRequestSnooze(workspace, observed.url, observed.createdAt));
        if (hasPendingTime || hasPendingSchedule || needsPrCheck || observedRemovedOrChanged) {
          void this.check();
        }
      }) ?? null;
    const timer = setInterval(
      () => void this.check(),
      this.deps.intervalMs ?? SNOOZE_CHECK_INTERVAL_MS,
    );
    (timer as unknown as { unref?: () => void }).unref?.();
    this.timer = timer;
    void this.check();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.clearNextWakeTimer();
    this.unsubscribeRegistry?.();
    this.unsubscribeRegistry = null;
    this.watchActivity(false);
    this.warnedMissingForgeWorkspaces.clear();
    for (const workspaceId of Array.from(this.changeRequestObservations.keys())) {
      this.stopObservingChangeRequest(workspaceId);
    }
  }

  /** Checks every pending snooze. Checks requested while one is queued run once. Never rejects. */
  check(): Promise<void> {
    if (this.stopped) return this.tail;
    this.queuedCheck ??= this.enqueue(async () => {
      this.queuedCheck = null;
      if (this.stopped) return;
      let pending = 0;
      let earliestPendingUntilMs: number | null = null;
      const activeChangeRequestWorkspaceIds = new Set<string>();

      for (const record of await this.deps.registry.listAll()) {
        if (this.stopped) return;
        if (record.archivedAt) continue;

        const changeRequestSnooze = record.changeRequestSnooze;
        if (isPendingChangeRequestSnooze(changeRequestSnooze)) {
          const stillPending = await this.checkChangeRequestSnooze(
            record.workspaceId,
            changeRequestSnooze,
          );
          if (stillPending) {
            pending += 1;
            activeChangeRequestWorkspaceIds.add(record.workspaceId);
          }
        }

        const timeSnooze = record.snooze;
        if (isPendingTimeSnooze(timeSnooze)) {
          if (await this.checkOne({ workspaceId: record.workspaceId, until: timeSnooze!.until })) {
            pending += 1;
            const untilMs = Date.parse(timeSnooze!.until);
            if (
              Number.isFinite(untilMs) &&
              (earliestPendingUntilMs === null || untilMs < earliestPendingUntilMs)
            ) {
              earliestPendingUntilMs = untilMs;
            }
          }
        }

        const scheduleSnooze = record.scheduleSnooze;
        if (isPendingScheduleSnooze(scheduleSnooze)) {
          if (await this.checkScheduleSnooze(record.workspaceId, scheduleSnooze.snoozedAt)) {
            pending += 1;
          }
        }
      }

      for (const workspaceId of Array.from(this.changeRequestObservations.keys())) {
        if (!activeChangeRequestWorkspaceIds.has(workspaceId)) {
          this.stopObservingChangeRequest(workspaceId);
        }
      }
      for (const workspaceId of Array.from(this.warnedMissingForgeWorkspaces)) {
        if (!activeChangeRequestWorkspaceIds.has(workspaceId)) {
          this.warnedMissingForgeWorkspaces.delete(workspaceId);
        }
      }

      if (this.timer && !this.stopped) {
        this.watchActivity(pending > 0);
        this.scheduleNextWakeTimer(earliestPendingUntilMs);
      }
    });
    return this.queuedCheck;
  }

  /** Wakes or drops one timed snooze. Returns whether it is still pending. */
  private async checkOne({
    workspaceId,
    until,
  }: {
    workspaceId: string;
    until: string;
  }): Promise<boolean> {
    // Only touch the snooze this check read. One set again meanwhile gets its own check.
    const isSameSnooze = (record: PersistedWorkspaceRecord) =>
      record.snooze !== null && record.snooze.until === until && record.snooze.notifiedAt === null;

    if (await this.deps.hasLeftDone(workspaceId)) {
      if (this.stopped) return false;
      await this.deps.registry.update(workspaceId, (record) =>
        !this.stopped && isSameSnooze(record)
          ? { ...record, snooze: null, updatedAt: this.now().toISOString() }
          : record,
      );
      return false;
    }

    if (this.stopped) return false;
    const now = this.now();
    if (Date.parse(until) > now.getTime()) return true;
    const notifiedAt = now.toISOString();
    const updated = await this.deps.registry.update(workspaceId, (record) =>
      !this.stopped && isSameSnooze(record)
        ? {
            ...record,
            snooze: { until, notifiedAt, requiresAttention: true },
            updatedAt: notifiedAt,
          }
        : record,
    );
    if (!this.stopped && updated?.snooze?.notifiedAt === notifiedAt) {
      this.deps.notify(updated);
    }
    return false;
  }

  /** Drops a pending schedule snooze if the workspace left Done (e.g. user sent a prompt). */
  private async checkScheduleSnooze(workspaceId: string, snoozedAt: string): Promise<boolean> {
    if (await this.deps.hasLeftDone(workspaceId)) {
      await this.deps.registry.update(workspaceId, (record) =>
        isPendingScheduleSnooze(record.scheduleSnooze) &&
        record.scheduleSnooze.snoozedAt === snoozedAt
          ? { ...record, scheduleSnooze: null, updatedAt: this.now().toISOString() }
          : record,
      );
      return false;
    }
    return !this.stopped;
  }

  /** Drops a pending PR snooze if the workspace left Done; otherwise ensures it is observed. */
  private async checkChangeRequestSnooze(
    workspaceId: string,
    snooze: WorkspaceChangeRequestSnooze,
  ): Promise<boolean> {
    if (await this.deps.hasLeftDone(workspaceId)) {
      await this.deps.registry.update(workspaceId, (record) =>
        matchesChangeRequestSnooze(record, snooze.url, snooze.createdAt)
          ? { ...record, changeRequestSnooze: null, updatedAt: this.now().toISOString() }
          : record,
      );
      this.stopObservingChangeRequest(workspaceId);
      return false;
    }

    if (this.stopped) return false;
    this.ensureObservingChangeRequest(workspaceId, snooze);
    return true;
  }

  private ensureObservingChangeRequest(
    workspaceId: string,
    snooze: WorkspaceChangeRequestSnooze,
  ): void {
    if (this.stopped) return;
    const existing = this.changeRequestObservations.get(workspaceId);
    const knownActivity =
      snooze.seenActivity !== null ? new Set(snooze.seenActivity) : new Set<string>();
    if (
      existing &&
      existing.forge === snooze.forge &&
      existing.url === snooze.url &&
      existing.createdAt === snooze.createdAt
    ) {
      existing.knownActivity = knownActivity;
      return;
    }

    this.stopObservingChangeRequest(workspaceId);
    const source = this.deps.changeRequestRouter?.source(snooze.forge);
    if (!source) {
      if (!this.warnedMissingForgeWorkspaces.has(workspaceId)) {
        this.warnedMissingForgeWorkspaces.add(workspaceId);
        this.deps.logger.warn(
          { workspaceId, forge: snooze.forge, url: snooze.url },
          "No change request source available for snoozed workspace",
        );
      }
      return;
    }
    this.warnedMissingForgeWorkspaces.delete(workspaceId);

    const entry: ActiveChangeRequestObservation = {
      forge: snooze.forge,
      url: snooze.url,
      createdAt: snooze.createdAt,
      knownActivity,
      release: () => {},
    };
    this.changeRequestObservations.set(workspaceId, entry);

    entry.release = source.observe(snooze.url, {
      knownActivity: () => entry.knownActivity,
      snapshot: (snapshot) =>
        this.enqueue(async () => {
          if (this.stopped || this.changeRequestObservations.get(workspaceId) !== entry) return;
          await this.handleChangeRequestSnapshot(workspaceId, entry, snapshot);
        }),
      error: (error) => {
        this.deps.logger.debug(
          { err: error, workspaceId, url: snooze.url, forge: snooze.forge },
          "Change request snooze poll failed",
        );
      },
    });
  }

  private async handleChangeRequestSnapshot(
    workspaceId: string,
    entry: ActiveChangeRequestObservation,
    snapshot: ChangeRequestSnapshot,
  ): Promise<void> {
    const isActiveEntry = () =>
      !this.stopped && this.changeRequestObservations.get(workspaceId) === entry;
    if (!isActiveEntry()) return;

    const record = await this.deps.registry.get(workspaceId);
    if (!isActiveEntry()) return;
    if (
      !record ||
      record.archivedAt ||
      !matchesChangeRequestSnooze(record, entry.url, entry.createdAt)
    ) {
      this.stopObservingChangeRequest(workspaceId);
      return;
    }
    const snooze = record.changeRequestSnooze!;

    if (await this.deps.hasLeftDone(workspaceId)) {
      if (!isActiveEntry()) return;
      await this.deps.registry.update(workspaceId, (candidate) =>
        isActiveEntry() && matchesChangeRequestSnooze(candidate, entry.url, entry.createdAt)
          ? { ...candidate, changeRequestSnooze: null, updatedAt: this.now().toISOString() }
          : candidate,
      );
      this.stopObservingChangeRequest(workspaceId);
      return;
    }
    if (!isActiveEntry()) return;

    const evaluation = evaluateChangeRequestSnoozeUpdate(
      snooze.baseline,
      snooze.seenActivity,
      snapshot,
      { snoozedAt: snooze.createdAt },
    );

    if (!evaluation.wake) {
      entry.knownActivity = new Set(evaluation.seenActivity);
      const changed =
        snooze.baseline === null ||
        snooze.seenActivity === null ||
        JSON.stringify(snooze.baseline) !== JSON.stringify(evaluation.status) ||
        evaluation.seenActivity.length !== snooze.seenActivity.length;
      if (changed) {
        await this.deps.registry.update(workspaceId, (candidate) =>
          isActiveEntry() &&
          matchesChangeRequestSnooze(candidate, entry.url, entry.createdAt) &&
          candidate.changeRequestSnooze
            ? {
                ...candidate,
                changeRequestSnooze: {
                  ...candidate.changeRequestSnooze,
                  baseline: evaluation.status,
                  seenActivity: evaluation.seenActivity,
                },
              }
            : candidate,
        );
      }
      return;
    }

    const nowIso = this.now().toISOString();
    const updated = await this.deps.registry.update(workspaceId, (candidate) =>
      isActiveEntry() &&
      matchesChangeRequestSnooze(candidate, entry.url, entry.createdAt) &&
      candidate.changeRequestSnooze
        ? {
            ...candidate,
            changeRequestSnooze: {
              ...candidate.changeRequestSnooze,
              baseline: evaluation.status,
              seenActivity: evaluation.seenActivity,
              wokeAt: nowIso,
              wakeReason: evaluation.reason,
              requiresAttention: true,
              notifiedAt: nowIso,
            },
            updatedAt: nowIso,
          }
        : candidate,
    );

    if (!isActiveEntry()) return;
    this.stopObservingChangeRequest(workspaceId);
    if (!this.stopped && updated?.changeRequestSnooze?.notifiedAt === nowIso) {
      this.deps.notify(updated, evaluation.reason);
    }
  }

  private stopObservingChangeRequest(workspaceId: string): void {
    const existing = this.changeRequestObservations.get(workspaceId);
    if (!existing) return;
    this.changeRequestObservations.delete(workspaceId);
    existing.release();
  }

  private clearNextWakeTimer(): void {
    if (this.nextWakeTimer) {
      clearTimeout(this.nextWakeTimer);
      this.nextWakeTimer = null;
    }
  }

  /** Arms a one-shot timer when the next timed snooze falls before the regular poll interval. */
  private scheduleNextWakeTimer(earliestPendingUntilMs: number | null): void {
    this.clearNextWakeTimer();
    if (earliestPendingUntilMs === null || this.stopped) return;
    const intervalMs = this.deps.intervalMs ?? SNOOZE_CHECK_INTERVAL_MS;
    const delay = Math.max(0, earliestPendingUntilMs - this.now().getTime());
    if (delay >= intervalMs) return;
    const timer = setTimeout(() => {
      this.nextWakeTimer = null;
      void this.check();
    }, delay);
    (timer as unknown as { unref?: () => void }).unref?.();
    this.nextWakeTimer = timer;
  }

  private watchActivity(watch: boolean): void {
    if (watch && !this.unsubscribeActivity) {
      this.unsubscribeActivity = this.deps.subscribeToActivity(() => void this.check());
    } else if (!watch && this.unsubscribeActivity) {
      this.unsubscribeActivity();
      this.unsubscribeActivity = null;
    }
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const run = this.tail.then(operation).catch((error: unknown) => {
      this.deps.logger.warn({ err: error }, "Failed to check workspace snoozes");
    });
    this.tail = run;
    return run;
  }
}
