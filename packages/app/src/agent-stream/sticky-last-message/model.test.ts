import { describe, expect, it, vi } from "vitest";
import { DEFAULT_RESUME_PROMPT } from "@getpaseo/protocol/restart-recovery";
import type { StreamItem, UserMessageItem } from "@/types/stream";
import {
  collectUserMessageAnchorsFromItems,
  combineStickyUserMessageAnchors,
  createStickyLastMessageStore,
  DEFAULT_STICKY_MOTION,
  EMPTY_STICKY_STATE,
  resolveNativeStickyAnchorBounds,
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
  it("keeps the last human prompt and jump target across restarts in history and live updates", () => {
    const history = [
      userMessage("first", "Review the output"),
      userMessage("last", "Clean up the SSH host pill"),
      userMessage("restart", DEFAULT_RESUME_PROMPT),
    ];
    const tail = collectUserMessageAnchorsFromItems(history, history.length);
    const head = [
      userMessage(
        "restart-again",
        `${DEFAULT_RESUME_PROMPT}\n\nThese background tasks were running and have stopped:\n- Watch tests`,
      ),
    ];
    const anchors = combineStickyUserMessageAnchors(tail, head);
    expect(anchors).toBe(tail);
    expect(anchors.at(-1)).toEqual({
      id: "last",
      messageId: "last",
      text: "Clean up the SSH host pill",
      aboveWindow: true,
    });
  });

  it("skips a custom recovery prompt but keeps the same words sent by the user", () => {
    const resume = "Keep going.";
    const tail = collectUserMessageAnchorsFromItems([userMessage("restart", resume)], 0, resume);
    expect(tail).toEqual([]);
    const anchors = combineStickyUserMessageAnchors(
      tail,
      [
        userMessage("human", resume, { clientMessageId: "submitted" }),
        userMessage("restart-again", resume),
      ],
      resume,
    );
    expect(anchors.map((anchor) => anchor.id)).toEqual(["human"]);
  });

  it("keeps user questions about the restart prompt", () => {
    const text = `${DEFAULT_RESUME_PROMPT}\n\nWhy did this happen?`;
    expect(collectUserMessageAnchorsFromItems([userMessage("question", text)], 0)).toHaveLength(1);
  });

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

  it("marks anchors with leading images or attachments as hasMedia", () => {
    const items: StreamItem[] = [
      userMessage("u-img", "With image", {
        images: [
          {
            storageType: "daemon-upload",
            id: "img-1",
            fileName: "photo.jpg",
            mimeType: "image/jpeg",
            size: 1024,
            path: "/tmp/photo.jpg",
          },
        ],
      }),
      userMessage("u-att", "With file", {
        attachments: [{ type: "text", mimeType: "text/plain", text: "attached snippet" }],
      }),
      userMessage("u-text", "Text only"),
    ];

    expect(collectUserMessageAnchorsFromItems(items, 0)).toEqual([
      { id: "u-img", messageId: "u-img", text: "With image", aboveWindow: false, hasMedia: true },
      { id: "u-att", messageId: "u-att", text: "With file", aboveWindow: false, hasMedia: true },
      { id: "u-text", messageId: "u-text", text: "Text only", aboveWindow: false },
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

  it("pushes the previous prompt using the image bubble top and waits for dockTop before docking", () => {
    // Turn 2 has a 58px image above a 1-line 53px text region -> total bubble height 111px.
    // Approaching from below: bubble top (50) pushes u1 upward before touching u2's image.
    const pushingFrame = resolveStickyPromptFrame({
      anchors,
      canScroll: true,
      measureAnchorBounds: boundsMap({
        u1: { top: -400, bottom: -347 },
        u2: { top: 50, dockTop: 108, bottom: 161 },
      }),
      getStickyHeight: () => 53,
    });
    expect(pushingFrame.message?.id).toBe("u1");
    expect(pushingFrame.motion.translateY).toBe(
      50 - (STICKY_REST_TOP_PX + 53 + STICKY_PUSH_GAP_PX),
    );

    // Image scrolling past top (top = -20 <= 4, dockTop = 38 > 4): u2 owns the top so u1 stays
    // hidden, and u2 waits until its text reaches restTop so no duplicate box appears.
    expect(
      resolveStickyPromptFrame({
        anchors,
        canScroll: true,
        measureAnchorBounds: boundsMap({
          u1: { top: -470, bottom: -417 },
          u2: { top: -20, dockTop: 38, bottom: 91 },
        }),
        getStickyHeight: () => 53,
      }),
    ).toEqual(EMPTY_STICKY_STATE);

    // Once the image clears and dockTop reaches restTop (4px), u2 docks flush with zero shadow/scrim.
    const dockedFrame = resolveStickyPromptFrame({
      anchors,
      canScroll: true,
      measureAnchorBounds: boundsMap({
        u1: { top: -504, bottom: -451 },
        u2: { top: -54, dockTop: STICKY_REST_TOP_PX, bottom: STICKY_REST_TOP_PX + 53 },
      }),
      getStickyHeight: () => 53,
    });
    expect(dockedFrame).toEqual({
      message: { id: "u2", messageId: "u2", text: "Second prompt" },
      motion: {
        translateY: 0,
        extraHeight: 0,
        fadeOpacity: 1,
        shadowOpacity: 0,
        scrimOpacity: 0,
      },
    });
  });

  it("unfolds multi-line text below an image starting from dockTop and clamps clipped media", () => {
    // 58px image + 3-line text (95px text region -> 153px total bubble), 2-line sticky height 74px.
    const unfoldedFrame = resolveStickyPromptFrame({
      anchors,
      canScroll: true,
      measureAnchorBounds: boundsMap({
        u1: { top: -54, dockTop: STICKY_REST_TOP_PX, bottom: STICKY_REST_TOP_PX + 95 },
      }),
      getStickyHeight: () => 74,
    });
    expect(unfoldedFrame.motion).toEqual({
      translateY: 0,
      extraHeight: 21,
      fadeOpacity: 0,
      shadowOpacity: 0,
      scrimOpacity: 0,
    });

    // Clipped gallery: images push text to dockTop = 100 while collapsed bubble bottom is already
    // at restTop + stickyHeight (57). Clamping ensures the sticky bubble docks once the bubble leaves.
    const clippedFrame = resolveStickyPromptFrame({
      anchors,
      canScroll: true,
      measureAnchorBounds: boundsMap({
        u1: { top: -240, dockTop: 100, bottom: STICKY_REST_TOP_PX + 53 },
      }),
      getStickyHeight: () => 53,
    });
    expect(clippedFrame.message?.id).toBe("u1");
    expect(clippedFrame.motion.extraHeight).toBe(0);
  });
});

describe("resolveNativeStickyAnchorBounds", () => {
  it("projects measured inline text offset and bubble height and defers unmeasured visible media", () => {
    const mediaAnchor: StickyUserMessageAnchor = {
      id: "u-img",
      messageId: "u-img",
      text: "With image",
      aboveWindow: false,
      hasMedia: true,
    };

    // Visible media row whose onLayout has not reported yet defers docking without losing top.
    expect(
      resolveNativeStickyAnchorBounds({
        anchor: mediaAnchor,
        top: -20,
        inlineMetrics: undefined,
        isRowVisible: true,
      }),
    ).toEqual({
      top: -20,
      dockTop: Number.POSITIVE_INFINITY,
      bottom: null,
    });

    // Offscreen media row scrolled above the viewport still floats immediately.
    expect(
      resolveNativeStickyAnchorBounds({
        anchor: mediaAnchor,
        top: -800,
        inlineMetrics: undefined,
        isRowVisible: false,
      }),
    ).toEqual({
      top: -800,
      dockTop: -800,
      bottom: null,
    });

    // Once onLayout reports textOffset and bubbleHeight, exact dockTop and bottom are projected.
    expect(
      resolveNativeStickyAnchorBounds({
        anchor: mediaAnchor,
        top: -54,
        inlineMetrics: { textOffset: 58, bubbleHeight: 111 },
        isRowVisible: true,
      }),
    ).toEqual({
      top: -54,
      dockTop: 4,
      bottom: 57,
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

  it("caches inline bubble metrics per message id and notifies listeners on change", () => {
    const store = createStickyLastMessageStore();
    const onMetrics = vi.fn();
    store.subscribeInlineMetrics(onMetrics);

    store.setInlineMetrics("u1", { textOffset: 58.2, bubbleHeight: 111.4 });
    expect(store.getInlineMetrics("u1")).toEqual({ textOffset: 58, bubbleHeight: 111 });
    expect(onMetrics).toHaveBeenCalledTimes(1);

    // Same rounded values do not re-notify.
    store.setInlineMetrics("u1", { textOffset: 57.9, bubbleHeight: 110.8 });
    expect(onMetrics).toHaveBeenCalledTimes(1);

    // Height changes notify listeners.
    store.setInlineMetrics("u1", { textOffset: 58, bubbleHeight: 160 });
    expect(store.getInlineMetrics("u1")).toEqual({ textOffset: 58, bubbleHeight: 160 });
    expect(onMetrics).toHaveBeenCalledTimes(2);
  });
});
