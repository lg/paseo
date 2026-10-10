import { describe, expect, test, vi } from "vitest";

import {
  type FinishedNotification,
  WorkspaceFinishedNotifications,
} from "./workspace-finished-notifications.js";

function createHarness() {
  const busy = new Set<string>();
  const finished = new Set<string>();
  const delivered: string[] = [];
  let onChange: (() => void) | null = null;
  /** While set, busy checks read `busy` and then wait for `releaseChecks` before answering. */
  let paused: { promise: Promise<void>; release: () => void } | null = null;
  const notifications = new WorkspaceFinishedNotifications({
    isWorkspaceBusy: async (workspaceId) => {
      const answer = busy.has(workspaceId);
      if (paused) await paused.promise;
      return answer;
    },
    isStillFinished: (agentId) => finished.has(agentId),
    deliver: ({ agentId }) => delivered.push(agentId),
    subscribeToActivity: (callback) => {
      onChange = callback;
      return () => {
        onChange = null;
      };
    },
  });
  return {
    busy,
    finished,
    delivered,
    notifications,
    isWatching: () => onChange !== null,
    /** Activity changed; resolves once the recheck it queued has run. */
    async activityChanged() {
      onChange?.();
      await notifications.recheck();
    },
    /** Activity changed, without waiting for the recheck it queues. */
    signalActivity() {
      onChange?.();
    },
    pauseChecks() {
      let release = () => {};
      const promise = new Promise<void>((resolve) => (release = resolve));
      paused = { promise, release };
    },
    releaseChecks() {
      paused?.release();
      paused = null;
    },
  };
}

function finishedIn(workspaceId: string, agentId: string): FinishedNotification {
  return { agentId, workspaceId };
}

describe("WorkspaceFinishedNotifications", () => {
  test("delivers right away when nothing else in the workspace is working", async () => {
    const harness = createHarness();
    harness.finished.add("agent-a");

    await harness.notifications.finished(finishedIn("ws-1", "agent-a"));

    expect(harness.delivered).toEqual(["agent-a"]);
    expect(harness.isWatching()).toBe(false);
  });

  test("holds the notification until the workspace is done", async () => {
    const harness = createHarness();
    harness.busy.add("ws-1");
    harness.finished.add("agent-a");

    await harness.notifications.finished(finishedIn("ws-1", "agent-a"));
    expect(harness.delivered).toEqual([]);
    expect(harness.isWatching()).toBe(true);

    await harness.activityChanged();
    expect(harness.delivered).toEqual([]);

    harness.busy.delete("ws-1");
    await harness.activityChanged();
    expect(harness.delivered).toEqual(["agent-a"]);
    expect(harness.isWatching()).toBe(false);
  });

  test("drops a held notification once the agent is no longer finished and unread", async () => {
    const harness = createHarness();
    harness.busy.add("ws-1");

    await harness.notifications.finished(finishedIn("ws-1", "agent-a"));
    harness.busy.delete("ws-1");
    await harness.activityChanged();

    expect(harness.delivered).toEqual([]);
    expect(harness.isWatching()).toBe(false);
  });

  test("does not deliver a result read while the first check ran", async () => {
    const harness = createHarness();
    harness.finished.add("agent-a");
    harness.pauseChecks();

    const delivery = harness.notifications.finished(finishedIn("ws-1", "agent-a"));
    harness.finished.delete("agent-a");
    harness.releaseChecks();
    await delivery;

    expect(harness.delivered).toEqual([]);
    expect(harness.isWatching()).toBe(false);
  });

  test("a workspace notifies once, for the agent that finished last", async () => {
    const harness = createHarness();
    harness.busy.add("ws-1");
    harness.finished.add("agent-a");
    harness.finished.add("agent-b");

    await harness.notifications.finished(finishedIn("ws-1", "agent-a"));
    harness.busy.delete("ws-1");
    await harness.notifications.finished(finishedIn("ws-1", "agent-b"));
    await harness.activityChanged();

    expect(harness.delivered).toEqual(["agent-b"]);
  });

  test("a recheck queued before the last agent finishes delivers only that agent", async () => {
    const harness = createHarness();
    harness.busy.add("ws-1");
    harness.finished.add("agent-a");
    harness.finished.add("agent-b");
    await harness.notifications.finished(finishedIn("ws-1", "agent-a"));

    harness.pauseChecks();
    harness.signalActivity();
    harness.busy.delete("ws-1");
    const last = harness.notifications.finished(finishedIn("ws-1", "agent-b"));
    harness.releaseChecks();
    await last;

    expect(harness.delivered).toEqual(["agent-b"]);
  });

  test("activity that ends during the first check still releases the notification", async () => {
    const harness = createHarness();
    harness.busy.add("ws-1");
    harness.finished.add("agent-a");
    harness.pauseChecks();

    const first = harness.notifications.finished(finishedIn("ws-1", "agent-a"));
    await Promise.resolve();
    // The check already read busy. The workspace goes idle before it answers.
    harness.busy.delete("ws-1");
    harness.signalActivity();
    harness.releaseChecks();
    await first;

    await vi.waitFor(() => expect(harness.delivered).toEqual(["agent-a"]));
  });

  test("dispose stops a check in flight from delivering or watching again", async () => {
    const harness = createHarness();
    harness.finished.add("agent-a");
    harness.pauseChecks();

    const delivery = harness.notifications.finished(finishedIn("ws-1", "agent-a"));
    harness.notifications.dispose();
    harness.releaseChecks();
    await delivery;
    await harness.notifications.finished(finishedIn("ws-1", "agent-a"));

    expect(harness.delivered).toEqual([]);
    expect(harness.isWatching()).toBe(false);
  });
});
