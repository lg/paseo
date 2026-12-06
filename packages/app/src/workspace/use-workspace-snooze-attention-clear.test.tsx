/** @vitest-environment jsdom */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { WorkspaceChangeRequestSnoozePayload } from "@getpaseo/protocol/messages";
import { useWorkspaceSnoozeAttentionClear } from "./use-workspace-snooze-attention-clear";

const visibilityState = vi.hoisted(() => ({
  visible: true,
  appStateListeners: new Set<() => void>(),
}));

vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_event: string, listener: () => void) => {
      visibilityState.appStateListeners.add(listener);
      return {
        remove: () => {
          visibilityState.appStateListeners.delete(listener);
        },
      };
    },
  },
}));

vi.mock("@/constants/platform", () => ({
  isWeb: true,
}));

vi.mock("@/utils/app-visibility", () => ({
  getIsAppActivelyVisible: () => visibilityState.visible,
}));

function makeClient(
  clearWorkspaceAttention: (workspaceId: string) => Promise<void> = vi.fn(async () => undefined),
): DaemonClient {
  return { clearWorkspaceAttention } as unknown as DaemonClient;
}

describe("useWorkspaceSnoozeAttentionClear", () => {
  beforeEach(() => {
    visibilityState.visible = true;
    visibilityState.appStateListeners.clear();
  });

  it("does not clear when workspace is already open, app becomes hidden, and PR wakes while hidden", () => {
    const clearWorkspaceAttention = vi.fn(async () => undefined);
    const client = makeClient(clearWorkspaceAttention);
    const pending: WorkspaceChangeRequestSnoozePayload = {
      url: "https://github.com/acme/repo/pull/42",
      wokeAt: null,
      wakeReason: null,
      requiresAttention: false,
    };

    const { rerender } = renderHook(
      ({ snooze }: { snooze: WorkspaceChangeRequestSnoozePayload }) =>
        useWorkspaceSnoozeAttentionClear({
          workspaceId: "ws-1",
          workspace: { changeRequestSnooze: snooze },
          client,
          isConnected: true,
          isWorkspaceFocused: true,
        }),
      { initialProps: { snooze: pending } },
    );

    // User backgrounds the app while still on the workspace before the PR wakes.
    visibilityState.visible = false;

    // PR wakes while the app is hidden.
    const woken: WorkspaceChangeRequestSnoozePayload = {
      url: "https://github.com/acme/repo/pull/42",
      wokeAt: "2026-11-23T12:00:00.000Z",
      wakeReason: "PR merged",
      requiresAttention: true,
    };
    rerender({ snooze: woken });

    expect(clearWorkspaceAttention).not.toHaveBeenCalled();

    // Returning to the app fires visibilitychange and clears attention once.
    act(() => {
      visibilityState.visible = true;
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(clearWorkspaceAttention).toHaveBeenCalledTimes(1);
    expect(clearWorkspaceAttention).toHaveBeenCalledWith("ws-1");

    // Repeated focus events for the same wake do not re-send.
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(clearWorkspaceAttention).toHaveBeenCalledTimes(1);
  });

  it("retries clearing if the request fails", async () => {
    const clearWorkspaceAttention = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("transient"))
      .mockResolvedValueOnce(undefined);
    const client = makeClient(clearWorkspaceAttention);
    const woken: WorkspaceChangeRequestSnoozePayload = {
      url: "https://github.com/acme/repo/pull/42",
      wokeAt: "2026-11-23T12:00:00.000Z",
      wakeReason: "New comment",
      requiresAttention: true,
    };

    renderHook(() =>
      useWorkspaceSnoozeAttentionClear({
        workspaceId: "ws-1",
        workspace: { changeRequestSnooze: woken },
        client,
        isConnected: true,
        isWorkspaceFocused: true,
      }),
    );

    expect(clearWorkspaceAttention).toHaveBeenCalledTimes(1);
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(clearWorkspaceAttention).toHaveBeenCalledTimes(2);
  });

  it("clears timed snooze attention once the workspace is viewed while visible", () => {
    const clearWorkspaceAttention = vi.fn(async () => undefined);
    const client = makeClient(clearWorkspaceAttention);

    renderHook(() =>
      useWorkspaceSnoozeAttentionClear({
        workspaceId: "ws-timed",
        workspace: {
          snoozedUntil: "2026-11-23T12:00:00.000Z",
          snoozeRequiresAttention: true,
        },
        client,
        isConnected: true,
        isWorkspaceFocused: true,
      }),
    );

    expect(clearWorkspaceAttention).toHaveBeenCalledTimes(1);
    expect(clearWorkspaceAttention).toHaveBeenCalledWith("ws-timed");
  });
});
