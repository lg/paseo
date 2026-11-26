import { describe, expect, it, vi } from "vitest";
import type { StreamItem, UserMessageItem } from "@/types/stream";
import {
  collectUserMessageAnchorsFromItems,
  combineStickyUserMessageAnchors,
  createStickyLastMessageStore,
  DEFAULT_STICKY_MOTION,
  EMPTY_STICKY_STATE,
  resolveStickyPromptFrame,
  STICKY_PUSH_GAP_PX,
  STICKY_REST_TOP_PX,
  type StickyAnchorBounds,
  type StickyUserMessageAnchor,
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

function boundsMap(entries: Record<string, StickyAnchorBounds>) {
  return (anchor: StickyUserMessageAnchor) => entries[anchor.id] ?? null;
}

describe("collectUserMessageAnchorsFromItems", () => {
  it("collects human user messages in order, flags aboveWindow, and skips peer agent messages", () => {
    const items: StreamItem[] = [
      userMessage("u1", "First prompt"),
      assistantMessage("a1", "reply 1"),
      userMessage("u2", "Peer update", { sender: { id: "peer-1", title: "Peer" } }),
      userMessage("u3", "  Second prompt \n "),
      assistantMessage("a2", "reply 2"),
    ];

    const tailAnchors = collectUserMessageAnchorsFromItems(items, 2);
    expect(tailAnchors).toEqual([
      { id: "u1", messageId: "u1", text: "First prompt", aboveWindow: true },
      { id: "u3", messageId: "u3", text: "Second prompt", aboveWindow: false },
    ]);

    const combined = combineStickyUserMessageAnchors(tailAnchors, [
      userMessage("u4", "Live head prompt"),
    ]);
    expect(combined).toEqual([
      { id: "u1", messageId: "u1", text: "First prompt", aboveWindow: true },
      { id: "u3", messageId: "u3", text: "Second prompt", aboveWindow: false },
      { id: "u4", messageId: "u4", text: "Live head prompt", aboveWindow: false },
    ]);
  });
});

describe("resolveStickyPromptFrame", () => {
  const anchors: StickyUserMessageAnchor[] = [
    { id: "u1", messageId: "u1", text: "First prompt", aboveWindow: false },
    { id: "u2", messageId: "u2", text: "Second prompt", aboveWindow: false },
    { id: "u3", messageId: "u3", text: "Third prompt", aboveWindow: false },
  ];

  it("returns empty when the entire conversation fits inside the viewport", () => {
    expect(
      resolveStickyPromptFrame({
        anchors,
        canScroll: false,
        measureAnchorBounds: () => ({ top: -10, bottom: 43 }),
        getStickyHeight: () => 53,
      }),
    ).toEqual(EMPTY_STICKY_STATE);
  });

  it("returns empty while the first user message is still below the sticky rest position", () => {
    expect(
      resolveStickyPromptFrame({
        anchors,
        canScroll: true,
        measureAnchorBounds: boundsMap({
          u1: { top: 48, bottom: 101 },
          u2: { top: 500, bottom: 553 },
          u3: { top: 1000, bottom: 1053 },
        }),
        getStickyHeight: () => 53,
      }),
    ).toEqual(EMPTY_STICKY_STATE);
  });

  it("unfolds a taller prompt flush to its inline bottom edge at restTop with zero fade and shadow", () => {
    // 3-line bubble (95px) vs collapsed 2-line sticky height (74px) -> 21px extra height at top=4.
    const frame = resolveStickyPromptFrame({
      anchors,
      canScroll: true,
      measureAnchorBounds: boundsMap({
        u1: { top: STICKY_REST_TOP_PX, bottom: STICKY_REST_TOP_PX + 95 },
        u2: { top: 400, bottom: 453 },
      }),
      getStickyHeight: () => 74,
    });

    expect(frame.message).toEqual({ id: "u1", messageId: "u1", text: "First prompt" });
    expect(frame.motion).toEqual({
      translateY: 0,
      extraHeight: 21,
      fadeOpacity: 0,
      shadowOpacity: 0,
      scrimOpacity: 0,
    });

    // Halfway collapsed (top = -6, bottom = 89): 11px extra height, fade halfway in, still no shadow.
    const midFrame = resolveStickyPromptFrame({
      anchors,
      canScroll: true,
      measureAnchorBounds: boundsMap({
        u1: { top: -6, bottom: 89 },
        u2: { top: 390, bottom: 443 },
      }),
      getStickyHeight: () => 74,
    });
    expect(midFrame.motion.extraHeight).toBe(11);
    expect(midFrame.motion.fadeOpacity).toBeCloseTo(10 / 21, 3);
    expect(midFrame.motion.shadowOpacity).toBe(0);

    // Past the bottom edge (top = -40, bottom = 55): collapsed to 2 lines with full fade, shadow, and scrim.
    const floatingFrame = resolveStickyPromptFrame({
      anchors,
      canScroll: true,
      measureAnchorBounds: boundsMap({
        u1: { top: -40, bottom: 55 },
        u2: { top: 356, bottom: 409 },
      }),
      getStickyHeight: () => 74,
    });
    expect(floatingFrame.motion).toEqual({
      translateY: 0,
      extraHeight: 0,
      fadeOpacity: 1,
      shadowOpacity: 1,
      scrimOpacity: 1,
    });
  });

  it("pushes the stuck prompt upward pixel-for-pixel and fades out the top scrim as the next prompt approaches", () => {
    const stickyHeight = 53;
    // pushStart = 4 + 53 + 16 = 73. At u2.top = 50, translateY = 50 - 73 = -23.
    const frame = resolveStickyPromptFrame({
      anchors,
      canScroll: true,
      measureAnchorBounds: boundsMap({
        u1: { top: -400, bottom: -347 },
        u2: { top: 50, bottom: 103 },
        u3: { top: 600, bottom: 653 },
      }),
      getStickyHeight: () => stickyHeight,
    });

    expect(frame.message).toEqual({ id: "u1", messageId: "u1", text: "First prompt" });
    expect(frame.motion.translateY).toBe(
      50 - (STICKY_REST_TOP_PX + stickyHeight + STICKY_PUSH_GAP_PX),
    );
    expect(frame.motion.scrimOpacity).toBe(0);
  });

  it("unmounts the outgoing bubble once pushed completely offscreen so no scrim paints over the incoming bubble", () => {
    // When u2.top = 8, visibleBottom = 8 - pushGap(16) = -8 -> hidden completely.
    expect(
      resolveStickyPromptFrame({
        anchors,
        canScroll: true,
        measureAnchorBounds: boundsMap({
          u1: { top: -440, bottom: -387 },
          u2: { top: 8, bottom: 61 },
        }),
        getStickyHeight: () => 53,
      }),
    ).toEqual(EMPTY_STICKY_STATE);
  });

  it("hands off seamlessly to the next prompt when it reaches the sticky rest top", () => {
    const frame = resolveStickyPromptFrame({
      anchors,
      canScroll: true,
      measureAnchorBounds: boundsMap({
        u1: { top: -446, bottom: -393 },
        u2: { top: STICKY_REST_TOP_PX, bottom: STICKY_REST_TOP_PX + 53 },
        u3: { top: 550, bottom: 603 },
      }),
      getStickyHeight: () => 53,
    });
    expect(frame.message).toEqual({ id: "u2", messageId: "u2", text: "Second prompt" });
    expect(frame.motion.translateY).toBe(0);
    expect(frame.motion.extraHeight).toBe(0);
    expect(frame.motion.shadowOpacity).toBe(0);
    expect(frame.motion.scrimOpacity).toBe(0);
  });

  it("clears the sticky bubble when an empty-text turn takes ownership", () => {
    const withEmpty: StickyUserMessageAnchor[] = [
      { id: "u1", messageId: "u1", text: "First prompt", aboveWindow: false },
      { id: "u2", messageId: "u2", text: "", aboveWindow: false },
    ];
    expect(
      resolveStickyPromptFrame({
        anchors: withEmpty,
        canScroll: true,
        measureAnchorBounds: boundsMap({
          u1: { top: -400, bottom: -347 },
          u2: { top: -20, bottom: 80 },
        }),
        getStickyHeight: () => 53,
      }),
    ).toEqual(EMPTY_STICKY_STATE);
  });

  it("treats aboveWindow anchors as scrolled above the viewport", () => {
    const aboveAnchors: StickyUserMessageAnchor[] = [
      { id: "u1", messageId: "u1", text: "Older prompt", aboveWindow: true },
    ];
    expect(
      resolveStickyPromptFrame({
        anchors: aboveAnchors,
        canScroll: true,
        measureAnchorBounds: () => null,
        getStickyHeight: () => 53,
      }),
    ).toEqual({
      message: { id: "u1", messageId: "u1", text: "Older prompt" },
      motion: DEFAULT_STICKY_MOTION,
    });
  });
});

describe("createStickyLastMessageStore", () => {
  it("notifies motion listeners without notifying message subscribers when only motion changes", () => {
    const store = createStickyLastMessageStore();
    const onMessage = vi.fn();
    const onMotion = vi.fn();
    store.subscribeMessage(onMessage);
    store.subscribeMotion(onMotion);

    store.setFrame({
      message: { id: "u1", messageId: "u1", text: "First prompt" },
      motion: DEFAULT_STICKY_MOTION,
    });
    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(onMotion).toHaveBeenLastCalledWith(DEFAULT_STICKY_MOTION);

    const pushedMotion = {
      translateY: -18,
      extraHeight: 12,
      fadeOpacity: 0.5,
      shadowOpacity: 0,
      scrimOpacity: 0,
    };
    store.setFrame({
      message: { id: "u1", messageId: "u1", text: "First prompt" },
      motion: pushedMotion,
    });
    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(onMotion).toHaveBeenLastCalledWith(pushedMotion);
  });

  it("caches measured bubble heights per message id and notifies height listeners", () => {
    const store = createStickyLastMessageStore();
    const onHeight = vi.fn();
    store.subscribeHeight(onHeight);

    store.setHeight("u1", 53.4);
    expect(store.getHeight("u1")).toBe(53);
    expect(onHeight).toHaveBeenCalledTimes(1);

    // Same rounded height does not re-notify.
    store.setHeight("u1", 53.2);
    expect(onHeight).toHaveBeenCalledTimes(1);

    // Unknown id falls back to the last measured height.
    expect(store.getHeight("u2")).toBe(53);
  });

  it("tracks mounted sticky id so inline bubbles hide and reveal atomically", () => {
    const store = createStickyLastMessageStore();
    const onMounted = vi.fn();
    store.subscribeMountedId(onMounted);

    store.setMountedId("u1");
    expect(store.getMountedId()).toBe("u1");
    expect(onMounted).toHaveBeenLastCalledWith("u1");

    // Switching directly to u2 before u1's cleanup runs never lets u1 clear u2.
    store.setMountedId("u2");
    store.clearMountedId("u1");
    expect(store.getMountedId()).toBe("u2");

    store.clearMountedId("u2");
    expect(store.getMountedId()).toBeNull();
    expect(onMounted).toHaveBeenLastCalledWith(null);
  });
});
