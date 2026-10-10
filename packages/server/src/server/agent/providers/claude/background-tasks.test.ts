import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, test } from "vitest";

import { ClaudeBackgroundTasks, type ClaudeBackgroundTasksContext } from "./background-tasks.js";

function system(message: Record<string, unknown>): SDKMessage {
  return { type: "system", ...message } as unknown as SDKMessage;
}

function live(...taskIds: string[]): SDKMessage {
  return system({
    subtype: "background_tasks_changed",
    tasks: taskIds.map((taskId) => ({
      task_id: taskId,
      task_type: "local_bash",
      description: `run ${taskId}`,
    })),
  });
}

function started(taskId: string, extra: Record<string, unknown> = {}): SDKMessage {
  return system({
    subtype: "task_started",
    task_id: taskId,
    task_type: "local_bash",
    description: `run ${taskId}`,
    ...extra,
  });
}

const inTurn = { turnInFlight: true, queuedInput: false };
const idle = { turnInFlight: false, queuedInput: false };
const init = system({ subtype: "init" });
const sessionIdle = system({ subtype: "session_state_changed", state: "idle" });
const result = { type: "result", subtype: "success" } as unknown as SDKMessage;

/** Starts background tasks in the order Claude sends: the full set, then each task_started. */
function startInBackground(
  tasks: ClaudeBackgroundTasks,
  taskIds: string[],
  context: ClaudeBackgroundTasksContext = inTurn,
): void {
  tasks.observe(live(...taskIds), context);
  for (const taskId of taskIds) tasks.observe(started(taskId, { is_backgrounded: true }), context);
}

describe("ClaudeBackgroundTasks", () => {
  test("runs while the set lists a task that task_started announced", () => {
    const tasks = new ClaudeBackgroundTasks();

    expect(tasks.observe(live("bash-1"), inTurn)).toBe(false);
    expect(tasks.observe(started("bash-1", { is_backgrounded: true }), inTurn)).toBe(true);
    expect(tasks.hasRunning).toBe(true);

    expect(tasks.observe(live(), inTurn)).toBe(true);
    expect(tasks.hasRunning).toBe(false);
  });

  test("counts a task whichever of task_started and the set arrives first", () => {
    const tasks = new ClaudeBackgroundTasks();

    expect(tasks.observe(started("bash-1", { is_backgrounded: true }), inTurn)).toBe(false);
    expect(tasks.observe(live("bash-1"), inTurn)).toBe(true);
    expect(tasks.hasRunning).toBe(true);
  });

  test("each background_tasks_changed replaces the running set", () => {
    const tasks = new ClaudeBackgroundTasks();
    startInBackground(tasks, ["bash-1", "agent-1"]);

    expect(tasks.observe(live("agent-1"), inTurn)).toBe(true);
    expect(tasks.list().map((task) => task.id)).toEqual(["agent-1"]);
    expect(tasks.observe(live("agent-1"), inTurn)).toBe(false);
  });

  test("a task with no end event stops running once the set drops it", () => {
    const tasks = new ClaudeBackgroundTasks();
    startInBackground(tasks, ["bash-1"]);

    expect(tasks.observe(live(), inTurn)).toBe(true);
    expect(tasks.hasRunning).toBe(false);
  });

  test("end events alone do not end a listed task", () => {
    const tasks = new ClaudeBackgroundTasks();
    startInBackground(tasks, ["bash-1"]);

    const stopped = system({ subtype: "task_notification", task_id: "bash-1", status: "stopped" });
    expect(tasks.observe(stopped, inTurn)).toBe(false);
    expect(tasks.hasRunning).toBe(true);
  });

  test("a foreground task moved to the background counts once the set lists it", () => {
    const tasks = new ClaudeBackgroundTasks();
    tasks.observe(started("bash-1", { is_backgrounded: false }), inTurn);
    const backgrounded = system({
      subtype: "task_updated",
      task_id: "bash-1",
      patch: { status: "running", is_backgrounded: true },
    });
    tasks.observe(backgrounded, inTurn);

    expect(tasks.observe(live("bash-1"), inTurn)).toBe(true);
    expect(tasks.hasRunning).toBe(true);
  });

  test("a task that ends between turns runs until the turn Claude starts to read it", () => {
    const tasks = new ClaudeBackgroundTasks();
    startInBackground(tasks, ["bash-1"]);

    expect(tasks.observe(live(), idle)).toBe(true);
    expect(tasks.list()).toEqual([]);
    expect(tasks.hasRunning).toBe(true);
    expect(tasks.observe(init, idle)).toBe(true);
    expect(tasks.hasRunning).toBe(false);
  });

  test("a message queued past the result runs until the turn Claude starts to answer it", () => {
    const tasks = new ClaudeBackgroundTasks();

    expect(tasks.observe(result, { turnInFlight: true, queuedInput: true })).toBe(true);
    expect(tasks.hasRunning).toBe(true);
    expect(tasks.observe(init, idle)).toBe(true);
    expect(tasks.hasRunning).toBe(false);

    expect(tasks.observe(result, inTurn)).toBe(false);
  });

  test("withdrawing the queued message ends the wait for its turn", () => {
    const tasks = new ClaudeBackgroundTasks();
    tasks.observe(result, { turnInFlight: true, queuedInput: true });

    expect(tasks.withdrawQueuedInput()).toBe(true);
    expect(tasks.hasRunning).toBe(false);
    expect(tasks.withdrawQueuedInput()).toBe(false);
  });

  test("withdrawing queued messages keeps waiting for the turn a finished task starts", () => {
    const tasks = new ClaudeBackgroundTasks();
    startInBackground(tasks, ["bash-1"]);
    tasks.observe(live(), idle);

    expect(tasks.withdrawQueuedInput()).toBe(false);
    expect(tasks.hasRunning).toBe(true);
  });

  test("Claude going idle ends the wait for a turn but not running tasks", () => {
    const tasks = new ClaudeBackgroundTasks();
    tasks.observe(result, { turnInFlight: true, queuedInput: true });
    expect(tasks.observe(sessionIdle, idle)).toBe(true);
    expect(tasks.hasRunning).toBe(false);

    startInBackground(tasks, ["bash-1"]);
    expect(tasks.observe(sessionIdle, idle)).toBe(false);
    expect(tasks.hasRunning).toBe(true);
  });

  test("a housekeeping task never reads as running, so an idle agent doesn't flicker", () => {
    const tasks = new ClaudeBackgroundTasks();

    expect(tasks.observe(live("ambient"), idle)).toBe(false);
    expect(tasks.observe(started("ambient", { skip_transcript: true }), idle)).toBe(false);
    expect(tasks.hasRunning).toBe(false);
    expect(tasks.observe(live(), idle)).toBe(false);
    expect(tasks.hasRunning).toBe(false);
  });

  test("reset forgets running tasks and reports whether that changed anything", () => {
    const tasks = new ClaudeBackgroundTasks();
    expect(tasks.reset()).toBe(false);

    startInBackground(tasks, ["bash-1"]);
    expect(tasks.reset()).toBe(true);
    expect(tasks.hasRunning).toBe(false);
  });
});

describe("ClaudeBackgroundTasks.list", () => {
  test("lists running background tasks with their kind and description", () => {
    const tasks = new ClaudeBackgroundTasks();
    tasks.observe(
      system({
        subtype: "background_tasks_changed",
        tasks: [
          { task_id: "bash-1", task_type: "local_bash", description: "swift test" },
          { task_id: "agent-1", task_type: "local_agent", description: "Review the diff" },
        ],
      }),
      inTurn,
    );
    tasks.observe(started("bash-1"), inTurn);
    tasks.observe(started("agent-1"), inTurn);

    expect(tasks.list()).toEqual([
      { id: "bash-1", type: "local_bash", description: "swift test" },
      { id: "agent-1", type: "local_agent", description: "Review the diff" },
    ]);
  });

  test("a new description on a running task is a change and survives the next set", () => {
    const tasks = new ClaudeBackgroundTasks();
    startInBackground(tasks, ["bash-1"]);

    const renamed = system({
      subtype: "task_updated",
      task_id: "bash-1",
      patch: { description: "swift test --filter Parser" },
    });
    expect(tasks.observe(renamed, inTurn)).toBe(true);
    tasks.observe(live("bash-1"), inTurn);
    expect(tasks.list()).toEqual([
      { id: "bash-1", type: "local_bash", description: "swift test --filter Parser" },
    ]);
  });
});
