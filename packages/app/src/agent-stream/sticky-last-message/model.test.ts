import { describe, expect, it, vi } from "vitest";
import type { StreamItem, UserMessageItem } from "@/types/stream";
import {
  createStickyLastMessageVisibility,
  findLastUserMessageInItems,
  isStickyRowScrolledPastTopNative,
  resolveStickyLastMessage,
} from "./model";

function userMessage(
  id: string,
  text: string,
  overrides: Partial<UserMessageItem> = {},
): UserMessageItem {
  return {
    kind: "user_message",
    id,
    text,
    timestamp: new Date("2026-04-20T00:00:00.000Z"),
    ...overrides,
  };
}

function assistantMessage(id: string, text: string): StreamItem {
  return {
    kind: "assistant_message",
    id,
    text,
    timestamp: new Date("2026-04-20T00:00:01.000Z"),
  };
}

describe("findLastUserMessageInItems", () => {
  it("returns the last human-authored user message and skips agent-to-agent messages", () => {
    const first = userMessage("u1", "First prompt");
    const second = userMessage("u2", "Follow-up prompt");
    const fromAgent = userMessage("u3", "Peer update", {
      sender: { id: "peer-1", title: "Peer" },
    });

    expect(
      findLastUserMessageInItems([
        first,
        assistantMessage("a1", "reply"),
        second,
        fromAgent,
        assistantMessage("a2", "reply 2"),
      ]),
    ).toBe(second);
  });

  it("returns null when no human user messages exist", () => {
    expect(
      findLastUserMessageInItems([
        assistantMessage("a1", "hello"),
        userMessage("u1", "from peer", { sender: { id: "peer-1", title: "Peer" } }),
      ]),
    ).toBeNull();
  });
});

describe("resolveStickyLastMessage", () => {
  it("prefers the latest user message from live head over tail", () => {
    const tailMessage = userMessage("u1", "Earlier prompt");
    const headMessage = userMessage("u2", "  Newest prompt \n ");

    expect(
      resolveStickyLastMessage({
        tailLastUserMessage: tailMessage,
        head: [headMessage, assistantMessage("a2", "working...")],
        isTimelineDetached: false,
      }),
    ).toEqual({
      id: "u2",
      messageId: "u2",
      text: "Newest prompt",
    });
  });

  it("returns null when the timeline is detached from the live tail", () => {
    expect(
      resolveStickyLastMessage({
        tailLastUserMessage: userMessage("u1", "Old prompt"),
        head: [],
        isTimelineDetached: true,
      }),
    ).toBeNull();
  });

  it("returns null when the latest user message has no text instead of falling back to an older turn", () => {
    const tailMessage = userMessage("u1", "Earlier prompt");
    const imageOnlyHeadMessage = userMessage("u2", "   ");

    expect(
      resolveStickyLastMessage({
        tailLastUserMessage: tailMessage,
        head: [imageOnlyHeadMessage],
        isTimelineDetached: false,
      }),
    ).toBeNull();
  });
});

describe("createStickyLastMessageVisibility", () => {
  it("notifies subscribers only when visibility actually changes", () => {
    const visibility = createStickyLastMessageVisibility();
    const listener = vi.fn();
    const unsubscribe = visibility.subscribe(listener);

    expect(visibility.get()).toBe(false);
    visibility.set(false);
    expect(listener).not.toHaveBeenCalled();

    visibility.set(true);
    expect(visibility.get()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    visibility.set(true);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    visibility.set(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("isStickyRowScrolledPastTopNative", () => {
  it("returns false while the bubble is still visible or below the viewport", () => {
    expect(
      isStickyRowScrolledPastTopNative({
        index: 2,
        position: 200,
        size: 100,
        startIndex: 0,
        offsetY: 250,
        headerHeight: 32,
        trailingAllowance: 32,
      }),
    ).toBe(false);

    // Scrolled above the message (message is below the viewport).
    expect(
      isStickyRowScrolledPastTopNative({
        index: 5,
        position: 800,
        size: 100,
        startIndex: 0,
        offsetY: 100,
        headerHeight: 32,
        trailingAllowance: 32,
      }),
    ).toBe(false);
  });

  it("returns true once the bubble bottom crosses the top edge", () => {
    // 32 (header) + 200 (position) + (100 - 32) (effectiveSize) = 300
    expect(
      isStickyRowScrolledPastTopNative({
        index: 2,
        position: 200,
        size: 100,
        startIndex: 3,
        offsetY: 300,
        headerHeight: 32,
        trailingAllowance: 32,
      }),
    ).toBe(true);
  });

  it("falls back to comparing against startIndex when layout metrics are missing", () => {
    expect(
      isStickyRowScrolledPastTopNative({
        index: 2,
        position: undefined,
        size: undefined,
        startIndex: 4,
        offsetY: 400,
        headerHeight: 32,
        trailingAllowance: 32,
      }),
    ).toBe(true);

    expect(
      isStickyRowScrolledPastTopNative({
        index: 5,
        position: undefined,
        size: undefined,
        startIndex: 4,
        offsetY: 400,
        headerHeight: 32,
        trailingAllowance: 32,
      }),
    ).toBe(false);
  });
});
