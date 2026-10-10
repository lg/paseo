import type {
  SDKBackgroundTasksChangedMessage,
  SDKMessage,
  SDKTaskUpdatedMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { AgentBackgroundTask } from "@getpaseo/protocol/messages";

type LiveTask = SDKBackgroundTasksChangedMessage["tasks"][number];
type TaskPatch = SDKTaskUpdatedMessage["patch"];

const ENDED_TASK_STATUSES = new Set(["completed", "failed", "killed"]);

export interface ClaudeBackgroundTasksContext {
  /** Whether a turn is open, so a result handed to Claude now lands in it. */
  turnInFlight: boolean;
  /** Whether a message sent to Claude during a turn has not started yet. */
  queuedInput: boolean;
}

/**
 * Tracks work Claude keeps doing after a turn ends: shell commands started with
 * `run_in_background`, monitors and background subagents, which keep running after the turn that
 * started them ends, so the agent reads idle while something it launched is still running.
 *
 * Membership comes from `background_tasks_changed`, which carries the full set of live background
 * tasks. Pairing `task_started` with `task_notification` instead leaves a task running forever when
 * one end event never arrives. The set is per CLI process, so callers reset it when the process
 * restarts.
 *
 * A task only counts once its `task_started` has also arrived without `skip_transcript`. The set
 * usually arrives first, and counting a housekeeping task until its `task_started` hides it would
 * flip an idle agent to running and back, which reads as the agent finishing.
 *
 * Claude also starts turns of its own: to read the result of a task that ended between turns, and
 * to answer a message that arrived while it wrote its final answer. Both count as running until
 * that turn's init, or the agent would read finished in the few milliseconds before it. Claude's
 * own idle state says nothing is coming, so it ends the wait too.
 */
export class ClaudeBackgroundTasks {
  /** The last full set of live background tasks Claude sent. */
  private live: AgentBackgroundTask[] = [];
  /** Tasks whose `task_started` arrived and is not housekeeping. */
  private readonly announced = new Set<string>();
  private awaitingTaskTurn = false;
  private awaitingInputTurn = false;

  get hasRunning(): boolean {
    return this.visible().length > 0 || this.awaitingTaskTurn || this.awaitingInputTurn;
  }

  /** The running background tasks, oldest first. */
  list(): AgentBackgroundTask[] {
    return this.visible().map((task) => ({
      id: task.id,
      type: task.type,
      description: task.description,
    }));
  }

  /** Returns true when the message changed the running tasks or `hasRunning`. */
  observe(message: SDKMessage, context: ClaudeBackgroundTasksContext): boolean {
    return this.track(() => this.apply(message, context));
  }

  /**
   * Claude confirmed every queued message withdrawn, so it won't start a turn to answer them.
   * Returns true when that changed `hasRunning`.
   */
  withdrawQueuedInput(): boolean {
    return this.track(() => {
      this.awaitingInputTurn = false;
    });
  }

  /** Forgets every task. Returns true when that changed `hasRunning`. */
  reset(): boolean {
    const before = this.hasRunning;
    this.live = [];
    this.announced.clear();
    this.awaitingTaskTurn = false;
    this.awaitingInputTurn = false;
    return before;
  }

  private visible(): AgentBackgroundTask[] {
    return this.live.filter((task) => this.announced.has(task.id));
  }

  private track(change: () => void): boolean {
    const beforeRunning = this.hasRunning;
    const beforeTasks = this.list();
    change();
    const afterTasks = this.list();
    return (
      beforeRunning !== this.hasRunning ||
      beforeTasks.length !== afterTasks.length ||
      afterTasks.some((task, index) => {
        const before = beforeTasks[index];
        return (
          task.id !== before.id ||
          task.type !== before.type ||
          task.description !== before.description
        );
      })
    );
  }

  private apply(message: SDKMessage, context: ClaudeBackgroundTasksContext): void {
    if (message.type === "result") {
      if (context.queuedInput) this.awaitingInputTurn = true;
      return;
    }
    if (message.type !== "system") return;
    switch (message.subtype) {
      case "init":
        this.awaitingTaskTurn = false;
        this.awaitingInputTurn = false;
        return;
      case "session_state_changed":
        if (message.state !== "idle") return;
        this.awaitingTaskTurn = false;
        this.awaitingInputTurn = false;
        return;
      case "background_tasks_changed":
        this.replaceLive(message.tasks, context);
        return;
      case "task_started":
        if (message.skip_transcript !== true) this.announced.add(message.task_id);
        return;
      case "task_updated":
        this.updateTask(message.task_id, message.patch);
        return;
      case "task_notification":
        this.forgetUnlisted(message.task_id);
        return;
      default:
        return;
    }
  }

  private replaceLive(tasks: LiveTask[], context: ClaudeBackgroundTasksContext): void {
    const next = tasks.map((task) => ({
      id: task.task_id,
      type: task.task_type,
      // Keeps a description a later task_updated gave the task.
      description:
        this.live.find((current) => current.id === task.task_id)?.description ?? task.description,
    }));
    const isLive = (taskId: string) => next.some((task) => task.id === taskId);
    const ended = this.visible().some((task) => !isLive(task.id));
    if (ended && !context.turnInFlight) this.awaitingTaskTurn = true;
    for (const task of this.live) {
      if (!isLive(task.id)) this.announced.delete(task.id);
    }
    this.live = next;
  }

  private updateTask(taskId: string, patch: TaskPatch): void {
    const task = this.live.find((candidate) => candidate.id === taskId);
    if (task && patch.description !== undefined) task.description = patch.description;
    if (!task && patch.status && ENDED_TASK_STATUSES.has(patch.status)) this.forgetUnlisted(taskId);
  }

  /**
   * Drops a task Claude ended that the set never listed, such as one that ran in the foreground.
   * A listed task is dropped when the set drops it, which is what marks it ended.
   */
  private forgetUnlisted(taskId: string): void {
    if (!this.live.some((task) => task.id === taskId)) this.announced.delete(taskId);
  }
}
