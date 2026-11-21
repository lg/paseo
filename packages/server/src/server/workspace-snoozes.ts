import type pino from "pino";
import type { PersistedWorkspaceRecord, WorkspaceRegistry } from "./workspace-registry.js";

const SNOOZE_CHECK_INTERVAL_MS = 15_000;

export interface WorkspaceSnoozesDeps {
  registry: Pick<WorkspaceRegistry, "listAll" | "update" | "subscribeToMutations">;
  /** Whether something moved the workspace out of Done: an agent working, waiting, failed or unread, or a working terminal. */
  hasLeftDone(workspaceId: string): Promise<boolean>;
  /** Calls back whenever activity that `hasLeftDone` reads may have changed. */
  subscribeToActivity(onChange: () => void): () => void;
  /** Sends the wake notification. Called once per snooze, after `notifiedAt` is stored. */
  notify(workspace: PersistedWorkspaceRecord): void;
  logger: pino.Logger;
  now?: () => Date;
  intervalMs?: number;
}

/**
 * Wakes snoozed workspaces. A snooze is pending until its time passes. Then the workspace is back
 * in Done, and this stores `notifiedAt` and sends one notification. Storing first means a restart
 * never sends it twice, and a snooze that came due while the daemon was down still notifies.
 *
 * A pending snooze is dropped when the workspace leaves Done, so messaging a snoozed workspace or a
 * schedule starting an agent in it brings it back for good. Activity is only watched while a
 * snooze is pending. Checks run one at a time, so the timer, a registry write and an activity
 * change never write the same record at once.
 */
export class WorkspaceSnoozes {
  private readonly now: () => Date;
  private timer: ReturnType<typeof setInterval> | null = null;
  private unsubscribeActivity: (() => void) | null = null;
  private unsubscribeRegistry: (() => void) | null = null;
  private tail: Promise<void> = Promise.resolve();
  private queuedCheck: Promise<void> | null = null;

  constructor(private readonly deps: WorkspaceSnoozesDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  start(): void {
    if (this.timer) return;
    // Not awaited: the registry waits on its listeners, and a check writes to the registry.
    this.unsubscribeRegistry =
      this.deps.registry.subscribeToMutations?.((mutation) => {
        if (mutation.workspace?.snooze) void this.check();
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
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.unsubscribeRegistry?.();
    this.unsubscribeRegistry = null;
    this.watchActivity(false);
  }

  /** Checks every pending snooze. Checks requested while one is queued run once. Never rejects. */
  check(): Promise<void> {
    this.queuedCheck ??= this.enqueue(async () => {
      this.queuedCheck = null;
      let pending = 0;
      for (const record of await this.deps.registry.listAll()) {
        const snooze = record.snooze;
        if (!snooze || snooze.notifiedAt || record.archivedAt) continue;
        if (await this.checkOne({ workspaceId: record.workspaceId, until: snooze.until })) {
          pending += 1;
        }
      }
      if (this.timer) this.watchActivity(pending > 0);
    });
    return this.queuedCheck;
  }

  /** Wakes or drops one snooze. Returns whether it is still pending. */
  private async checkOne({
    workspaceId,
    until,
  }: {
    workspaceId: string;
    until: string;
  }): Promise<boolean> {
    // Only touch the snooze this check read. One set again meanwhile gets its own check.
    const isSameSnooze = (record: PersistedWorkspaceRecord) =>
      record.snooze?.until === until && record.snooze.notifiedAt === null;

    if (await this.deps.hasLeftDone(workspaceId)) {
      await this.deps.registry.update(workspaceId, (record) =>
        isSameSnooze(record)
          ? { ...record, snooze: null, updatedAt: this.now().toISOString() }
          : record,
      );
      return false;
    }

    const now = this.now();
    if (Date.parse(until) > now.getTime()) return true;
    const notifiedAt = now.toISOString();
    const updated = await this.deps.registry.update(workspaceId, (record) =>
      isSameSnooze(record)
        ? { ...record, snooze: { until, notifiedAt }, updatedAt: notifiedAt }
        : record,
    );
    if (updated?.snooze?.notifiedAt === notifiedAt) this.deps.notify(updated);
    return false;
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
