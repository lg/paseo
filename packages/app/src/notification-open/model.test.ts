import { describe, expect, it } from "vitest";
import {
  createNotificationOpenRouter,
  isNotificationStartupReady,
  parseNotificationOpenTarget,
} from "./model";
import type { NotificationOpenSource, NotificationTap } from "./source";

class FakeSource implements NotificationOpenSource {
  listeners = new Set<(tap: NotificationTap) => void>();
  acknowledged: string[] = [];
  launchReads = 0;
  constructor(readonly launch: NotificationTap | null) {}
  subscribe(onTap: (tap: NotificationTap) => void) {
    this.listeners.add(onTap);
    return () => {
      this.listeners.delete(onTap);
    };
  }
  async takeLaunchTap() {
    this.launchReads++;
    return this.launch;
  }
  acknowledge(tap: NotificationTap) {
    this.acknowledged.push(tap.id);
  }
  tap(tap: NotificationTap) {
    for (const listener of this.listeners) listener(tap);
  }
}
const launch: NotificationTap = {
  id: "one",
  data: { serverId: "host", workspaceId: "stale", agentId: "agent" },
};
async function flush() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

describe("notification open", () => {
  it("lets the restored chat paint and the cached directory settle before switching agents", () => {
    const startup = {
      pathname: "/h/host/workspace/previous",
      cachePaintPending: true,
      cachedDirectoryRestored: false,
    };
    expect(isNotificationStartupReady(startup)).toBe(false);
    expect(isNotificationStartupReady({ ...startup, cachedDirectoryRestored: true })).toBe(false);
    expect(isNotificationStartupReady({ ...startup, cachePaintPending: false })).toBe(false);
    expect(
      isNotificationStartupReady({
        ...startup,
        cachePaintPending: false,
        cachedDirectoryRestored: true,
      }),
    ).toBe(true);
  });

  it("waits for startup redirects but does not require a saved host", () => {
    const startup = { cachePaintPending: false, cachedDirectoryRestored: undefined };
    expect(isNotificationStartupReady({ ...startup, pathname: "/" })).toBe(false);
    expect(isNotificationStartupReady({ ...startup, pathname: "/h/host" })).toBe(false);
    expect(isNotificationStartupReady({ ...startup, pathname: "/open-project" })).toBe(true);
  });

  it.each([
    [undefined, null],
    [null, null],
    [[], null],
    [{ agentId: "a" }, null],
    [{ serverId: " " }, null],
    [{ serverId: " h " }, { kind: "host", serverId: "h" }],
    [
      { serverId: "h", agentId: "a" },
      { kind: "agent", serverId: "h", agentId: "a" },
    ],
    [
      { serverId: "h", workspaceId: "stale", agentId: "a" },
      { kind: "agent", serverId: "h", agentId: "a" },
    ],
    [
      { serverId: "h", workspaceId: "w", terminalId: "t", agentId: "a" },
      { kind: "terminal", serverId: "h", workspaceId: "w", terminalId: "t" },
    ],
    [{ kind: "plugin", serverId: "h", pluginId: "p" }, null],
    [{ kind: "plugin", serverId: "h", notificationId: "n" }, null],
    [
      {
        kind: "plugin",
        serverId: "h",
        pluginId: "ci",
        notificationId: "n-1",
        open: { type: "screen", screenId: "report", params: { id: "42" } },
        data: { buildId: 42 },
      },
      {
        kind: "plugin",
        serverId: "h",
        pluginId: "ci",
        notificationId: "n-1",
        open: { type: "screen", screenId: "report", params: { id: "42" } },
        data: { buildId: 42 },
      },
    ],
    [
      { serverId: "h", workspaceId: "w" },
      { kind: "workspace", serverId: "h", workspaceId: "w" },
    ],
  ])("parses %j", (data, expected) => {
    expect(parseNotificationOpenTarget(data)).toEqual(expected);
  });

  function setup(whenReadyToNavigate = () => Promise.resolve()) {
    const source = new FakeSource(launch);
    const agents: unknown[] = [];
    const routes: string[] = [];
    const terminals: unknown[] = [];
    const workspaces: unknown[] = [];
    const router = createNotificationOpenRouter({
      source,
      openAgent: (target) => {
        agents.push(target);
      },
      openTerminal: (target) => {
        terminals.push(target);
      },
      openWorkspace: (target) => {
        workspaces.push(target);
      },
      openRoute: (route) => {
        routes.push(route);
      },
      whenReadyToNavigate,
    });
    return { source, agents, routes, terminals, workspaces, router };
  }

  it("opens the workspace a woken snooze names", async () => {
    const { source, workspaces, router } = setup();
    const stop = router.start();
    await flush();
    source.tap({ id: "snooze", data: { serverId: "host", workspaceId: "ws" } });
    await flush();
    expect(workspaces).toEqual([{ kind: "workspace", serverId: "host", workspaceId: "ws" }]);
    expect(source.acknowledged).toContain("snooze");
    stop();
  });

  it("takes the launch tap once across remounts", async () => {
    const { source, agents, router } = setup();
    router.start()();
    const stop = router.start();
    await flush();
    expect(source.launchReads).toBe(1);
    expect(agents).toEqual([{ serverId: "host", agentId: "agent" }]);
    stop();
  });

  it("ignores listener replay of the launch tap after remount", async () => {
    const { source, agents, router } = setup();
    const stop = router.start();
    await flush();
    stop();
    const stopAgain = router.start();
    source.tap(launch);
    await flush();
    expect(agents).toEqual([{ serverId: "host", agentId: "agent" }]);
    expect(source.acknowledged).toEqual(["one"]);
    stopAgain();
  });

  it("waits for readiness before dispatch and acknowledgement", async () => {
    let ready = () => {};
    const readiness = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const { source, agents, router } = setup(() => readiness);
    const stop = router.start();
    await flush();
    expect(agents).toEqual([]);
    expect(source.acknowledged).toEqual([]);
    ready();
    await flush();
    expect(agents).toEqual([{ serverId: "host", agentId: "agent" }]);
    expect(source.acknowledged).toEqual(["one"]);
    stop();
  });

  it("acknowledges each distinct tap including invalid targets", async () => {
    const { source, agents, router } = setup();
    const stop = router.start();
    await flush();
    source.tap({ id: "two", data: { serverId: "host", agentId: "second" } });
    source.tap({ id: "invalid", data: undefined });
    await flush();
    expect(agents).toEqual([
      { serverId: "host", agentId: "agent" },
      { serverId: "host", agentId: "second" },
    ]);
    expect(source.acknowledged).toEqual(["one", "two", "invalid"]);
    stop();
  });

  it("dispatches terminals and hosts through their navigation capabilities", async () => {
    const { source, routes, terminals, router } = setup();
    const stop = router.start();
    source.tap({
      id: "terminal",
      data: { serverId: "host", workspaceId: "ws", terminalId: "term" },
    });
    source.tap({ id: "host", data: { serverId: "host" } });
    await flush();
    expect(routes).toEqual(["/h/host"]);
    expect(terminals).toEqual([
      { kind: "terminal", serverId: "host", workspaceId: "ws", terminalId: "term" },
    ]);
    stop();
  });
});
