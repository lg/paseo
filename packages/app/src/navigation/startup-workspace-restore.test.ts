import { describe, expect, it } from "vitest";
import {
  createStartupWorkspaceRestoreStore,
  resolveStartupWorkspaceRestoreOutcome,
} from "./startup-workspace-restore";

describe("createStartupWorkspaceRestoreStore", () => {
  it("tracks and clears a pending startup workspace restore", () => {
    const store = createStartupWorkspaceRestoreStore();
    let notifications = 0;
    const unsubscribe = store.subscribe(() => {
      notifications += 1;
    });

    expect(store.getPending()).toBeNull();
    expect(store.isPending("srv-1", "ws-1")).toBe(false);

    store.mark({ serverId: "srv-1", workspaceId: "ws-1" });
    expect(store.isPending("srv-1", "ws-1")).toBe(true);
    expect(store.isPending("srv-1", "ws-2")).toBe(false);
    expect(notifications).toBe(1);

    // Repeating the same mark is a no-op.
    store.mark({ serverId: "srv-1", workspaceId: "ws-1" });
    expect(notifications).toBe(1);

    // Clearing with a non-matching selection leaves the pending restore intact.
    store.clear({ serverId: "srv-1", workspaceId: "ws-2" });
    expect(store.isPending("srv-1", "ws-1")).toBe(true);
    expect(notifications).toBe(1);

    // Clearing with the matching selection clears it.
    store.clear({ serverId: "srv-1", workspaceId: "ws-1" });
    expect(store.getPending()).toBeNull();
    expect(notifications).toBe(2);

    unsubscribe();
  });

  it("clears unconditionally when no expected selection is passed", () => {
    const store = createStartupWorkspaceRestoreStore();
    store.mark({ serverId: "srv-1", workspaceId: "ws-1" });

    store.clear();

    expect(store.getPending()).toBeNull();
  });
});

describe("resolveStartupWorkspaceRestoreOutcome", () => {
  it("does nothing for non-startup workspace visits", () => {
    expect(
      resolveStartupWorkspaceRestoreOutcome({
        isPendingStartupRestore: false,
        hasHydratedWorkspaces: true,
        workspaceExists: false,
        routeStateKind: "missing",
      }),
    ).toBe("none");
  });

  it("waits until live workspace hydration completes", () => {
    expect(
      resolveStartupWorkspaceRestoreOutcome({
        isPendingStartupRestore: true,
        hasHydratedWorkspaces: false,
        workspaceExists: true,
        routeStateKind: "reconnecting",
      }),
    ).toBe("none");
    expect(
      resolveStartupWorkspaceRestoreOutcome({
        isPendingStartupRestore: true,
        hasHydratedWorkspaces: false,
        workspaceExists: false,
        routeStateKind: "loading",
      }),
    ).toBe("none");
  });

  it("confirms the startup restore when the live host still has the workspace", () => {
    expect(
      resolveStartupWorkspaceRestoreOutcome({
        isPendingStartupRestore: true,
        hasHydratedWorkspaces: true,
        workspaceExists: true,
        routeStateKind: "ready",
      }),
    ).toBe("confirm");
  });

  it("redirects away when live hydration proves the startup-restored workspace is missing", () => {
    expect(
      resolveStartupWorkspaceRestoreOutcome({
        isPendingStartupRestore: true,
        hasHydratedWorkspaces: true,
        workspaceExists: false,
        routeStateKind: "missing",
      }),
    ).toBe("redirect");
  });

  it("does not redirect when an offline or agent-recovery route state owns the screen", () => {
    expect(
      resolveStartupWorkspaceRestoreOutcome({
        isPendingStartupRestore: true,
        hasHydratedWorkspaces: true,
        workspaceExists: false,
        routeStateKind: "unreachable",
      }),
    ).toBe("none");
    expect(
      resolveStartupWorkspaceRestoreOutcome({
        isPendingStartupRestore: true,
        hasHydratedWorkspaces: true,
        workspaceExists: false,
        routeStateKind: "archived",
      }),
    ).toBe("none");
  });
});
