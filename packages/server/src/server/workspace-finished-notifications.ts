export interface FinishedNotification {
  agentId: string;
  workspaceId: string;
}

export interface WorkspaceFinishedNotificationsDeps {
  /** Whether anything in the workspace is still working: agents, their background work, terminals. */
  isWorkspaceBusy(workspaceId: string): Promise<boolean>;
  /** Whether the agent is still finished and unread, so the notification still says something. */
  isStillFinished(agentId: string): boolean;
  deliver(notification: FinishedNotification): void;
  /** Calls back whenever activity that `isWorkspaceBusy` reads may have changed. */
  subscribeToActivity(onChange: () => void): () => void;
}

/**
 * Holds an agent's "finished" notification until its workspace is done, so the notification
 * doesn't arrive while another agent, background work or a terminal in the same workspace is still
 * working. A workspace holds one notification: the agent that finished last.
 *
 * A notification replaces its workspace's held one as soon as it arrives, before any check runs,
 * so a check already queued delivers only the newest. Watching starts before the first check, so
 * activity that ends while a check awaits still triggers another.
 */
export class WorkspaceFinishedNotifications {
  private readonly held = new Map<string, FinishedNotification>();
  private unsubscribe: (() => void) | null = null;
  private tail: Promise<void> = Promise.resolve();
  private queuedRecheck: Promise<void> | null = null;
  private disposed = false;

  constructor(private readonly deps: WorkspaceFinishedNotificationsDeps) {}

  finished(notification: FinishedNotification): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.held.set(notification.workspaceId, notification);
    this.unsubscribe ??= this.deps.subscribeToActivity(() => void this.recheck());
    return this.recheck();
  }

  dispose(): void {
    this.disposed = true;
    this.held.clear();
    this.stopWatchingWhenEmpty();
  }

  /** Delivers held notifications whose workspace is done. Rechecks queued together run once. */
  recheck(): Promise<void> {
    this.queuedRecheck ??= this.enqueue(async () => {
      this.queuedRecheck = null;
      for (const workspaceId of this.held.keys()) {
        const busy = await this.deps.isWorkspaceBusy(workspaceId);
        if (this.disposed) return;
        // Read after the check: a newer notification may have replaced the one it started for.
        const notification = this.held.get(workspaceId);
        if (busy || !notification) continue;
        this.held.delete(workspaceId);
        if (this.deps.isStillFinished(notification.agentId)) this.deps.deliver(notification);
      }
      this.stopWatchingWhenEmpty();
    });
    return this.queuedRecheck;
  }

  private stopWatchingWhenEmpty(): void {
    if (this.held.size > 0) return;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const run = this.tail.then(operation);
    this.tail = run.catch(() => {});
    return run;
  }
}
