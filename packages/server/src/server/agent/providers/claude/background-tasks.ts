import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

const TERMINAL_TASK_STATUSES = new Set(["completed", "failed", "killed", "stopped"]);

/**
 * Tracks Claude tasks that run in the background: shell commands started with
 * `run_in_background`, monitors and background subagents. They keep working after the turn that
 * started them ends, so the agent reads idle while something it launched is still running.
 *
 * Ambient housekeeping tasks (`skip_transcript`) are ignored.
 */
export class ClaudeBackgroundTasks {
  private readonly started = new Set<string>();
  private readonly running = new Set<string>();

  get hasRunning(): boolean {
    return this.running.size > 0;
  }

  /** Returns true when the message changed `hasRunning`. */
  observe(message: SDKMessage): boolean {
    if (message.type !== "system") return false;
    const before = this.hasRunning;
    switch (message.subtype) {
      case "task_started":
        if (message.skip_transcript === true) break;
        this.started.add(message.task_id);
        if (message.is_backgrounded === true) this.running.add(message.task_id);
        break;
      case "task_updated":
        if (message.patch.status && TERMINAL_TASK_STATUSES.has(message.patch.status)) {
          this.forget(message.task_id);
        } else if (message.patch.is_backgrounded === true && this.started.has(message.task_id)) {
          this.running.add(message.task_id);
        }
        break;
      case "task_notification":
        this.forget(message.task_id);
        break;
      default:
        return false;
    }
    return before !== this.hasRunning;
  }

  /** Forgets every task. Returns true when that changed `hasRunning`. */
  reset(): boolean {
    const before = this.hasRunning;
    this.started.clear();
    this.running.clear();
    return before;
  }

  private forget(taskId: string): void {
    this.started.delete(taskId);
    this.running.delete(taskId);
  }
}
