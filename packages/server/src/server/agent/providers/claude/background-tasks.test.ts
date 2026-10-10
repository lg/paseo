import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, test } from "vitest";

import { ClaudeBackgroundTasks } from "./background-tasks.js";

function system(message: Record<string, unknown>): SDKMessage {
  return { type: "system", ...message } as unknown as SDKMessage;
}

function started(taskId: string, extra: Record<string, unknown> = {}): SDKMessage {
  return system({
    subtype: "task_started",
    task_id: taskId,
    task_type: "local_bash",
    description: "swift test",
    ...extra,
  });
}

function notification(taskId: string): SDKMessage {
  return system({ subtype: "task_notification", task_id: taskId, status: "completed" });
}

describe("ClaudeBackgroundTasks", () => {
  test("runs from a backgrounded task_started until its task_notification", () => {
    const tasks = new ClaudeBackgroundTasks();

    expect(tasks.observe(started("bash-1", { is_backgrounded: true }))).toBe(true);
    expect(tasks.hasRunning).toBe(true);

    expect(tasks.observe(notification("bash-1"))).toBe(true);
    expect(tasks.hasRunning).toBe(false);
  });

  test("stays running until the last background task finishes", () => {
    const tasks = new ClaudeBackgroundTasks();
    tasks.observe(started("bash-1", { is_backgrounded: true }));

    expect(tasks.observe(started("agent-1", { is_backgrounded: true }))).toBe(false);
    expect(tasks.observe(notification("bash-1"))).toBe(false);
    expect(tasks.hasRunning).toBe(true);
    expect(tasks.observe(notification("agent-1"))).toBe(true);
    expect(tasks.hasRunning).toBe(false);
  });

  test("ignores foreground tasks until they move to the background", () => {
    const tasks = new ClaudeBackgroundTasks();

    expect(tasks.observe(started("bash-1", { is_backgrounded: false }))).toBe(false);
    expect(tasks.hasRunning).toBe(false);

    const backgrounded = system({
      subtype: "task_updated",
      task_id: "bash-1",
      patch: { is_backgrounded: true },
    });
    expect(tasks.observe(backgrounded)).toBe(true);
    expect(tasks.hasRunning).toBe(true);
  });

  test("a terminal task_updated ends the task", () => {
    const tasks = new ClaudeBackgroundTasks();
    tasks.observe(started("bash-1", { is_backgrounded: true }));

    const killed = system({
      subtype: "task_updated",
      task_id: "bash-1",
      patch: { status: "killed" },
    });
    expect(tasks.observe(killed)).toBe(true);
    expect(tasks.hasRunning).toBe(false);
  });

  test("ignores housekeeping tasks", () => {
    const tasks = new ClaudeBackgroundTasks();

    expect(
      tasks.observe(started("ambient", { is_backgrounded: true, skip_transcript: true })),
    ).toBe(false);
    expect(tasks.hasRunning).toBe(false);
  });

  test("reset forgets running tasks and reports whether that changed anything", () => {
    const tasks = new ClaudeBackgroundTasks();
    expect(tasks.reset()).toBe(false);

    tasks.observe(started("bash-1", { is_backgrounded: true }));
    expect(tasks.reset()).toBe(true);
    expect(tasks.hasRunning).toBe(false);
  });
});
