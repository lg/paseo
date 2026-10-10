import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentBackgroundTask } from "@getpaseo/protocol/messages";

const TERMINAL_TASK_STATUSES = new Set(["completed", "failed", "killed", "stopped"]);

/**
 * Tracks Claude tasks that run in the background: shell commands started with
 * `run_in_background`, monitors and background subagents. They keep working after the turn that
 * started them ends, so the agent reads idle while something it launched is still running.
 *
 * Ambient housekeeping tasks (`skip_transcript`) are ignored.
 */
export class ClaudeBackgroundTasks {
  private readonly started = new Map<string, AgentBackgroundTask>();
  private readonly running = new Set<string>();

  get hasRunning(): boolean {
    return this.running.size > 0;
  }

  /** The running background tasks, oldest first. */
  list(): AgentBackgroundTask[] {
    return [...this.running].flatMap((taskId) => {
      const task = this.started.get(taskId);
      return task ? [{ ...task }] : [];
    });
  }

  /** Returns true when the message changed the running tasks. */
  observe(message: SDKMessage): boolean {
    if (message.type !== "system") return false;
    switch (message.subtype) {
      case "task_started": {
        if (message.skip_transcript === true) return false;
        this.started.set(message.task_id, {
          id: message.task_id,
          type: message.task_type ?? "unknown",
          description: message.description,
        });
        if (message.is_backgrounded !== true) return false;
        this.running.add(message.task_id);
        return true;
      }
      case "task_updated": {
        const { patch } = message;
        if (patch.status && TERMINAL_TASK_STATUSES.has(patch.status)) {
          return this.forget(message.task_id);
        }
        const task = this.started.get(message.task_id);
        if (!task) return false;
        let changed = false;
        if (patch.description !== undefined && patch.description !== task.description) {
          task.description = patch.description;
          changed = this.running.has(message.task_id);
        }
        if (patch.is_backgrounded === true && !this.running.has(message.task_id)) {
          this.running.add(message.task_id);
          changed = true;
        }
        return changed;
      }
      case "task_notification":
        return this.forget(message.task_id);
      default:
        return false;
    }
  }

  /** Forgets every task. Returns true when that changed the running tasks. */
  reset(): boolean {
    const before = this.hasRunning;
    this.started.clear();
    this.running.clear();
    return before;
  }

  private forget(taskId: string): boolean {
    this.started.delete(taskId);
    return this.running.delete(taskId);
  }
}
