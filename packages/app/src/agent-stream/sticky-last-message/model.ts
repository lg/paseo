import { createContext, useContext, useState, useSyncExternalStore } from "react";
import { DEFAULT_RESUME_PROMPT } from "@getpaseo/protocol/restart-recovery";
import { getStreamItemMessageId, type StreamItem } from "@/types/stream";

export const STICKY_REST_TOP_PX = 4;
export const STICKY_PUSH_GAP_PX = 16;

// Matches MessagePreview's collapsed preview height so normal long prompts unfold cleanly into
// their inline spot without letting an expanded multi-screen log cover the whole viewport.
const MAX_UNFOLD_EXTRA_PX = 240;
// Once an outgoing bubble's bottom (including its subtle drop shadow) clears top:0, unmount it so
// the top scrim never paints over the incoming bubble.
const OFFSCREEN_HIDE_BOTTOM_PX = -8;
const FADE_RAMP_PX = 24;
const SHADOW_RAMP_PX = 16;
const SCRIM_RAMP_PX = 12;

export interface StickyLastMessage {
  id: string;
  messageId: string;
  text: string;
}

/**
 * Chronological human-authored user message in the loaded stream.
 * Messages with empty text stay in the list with `text: ""` so an image-only turn still pushes
 * the previous prompt away and takes ownership (showing no text bubble) instead of leaving the
 * older prompt stuck over the new turn.
 */
export interface StickyUserMessageAnchor {
  id: string;
  messageId: string;
  text: string;
  aboveWindow: boolean;
  /** True when images or attachments render above the text inside the inline bubble. */
  hasMedia?: boolean;
}

export interface StickyAnchorBounds {
  /** Top of the full inline bubble (including any images or attachments above the text). */
  top: number;
  /**
   * Top of the text-only handoff region (`textTop - bubblePaddingTop`).
   * Omit when identical to `top` (text-only messages).
   */
  dockTop?: number;
  bottom: number | null;
}

export interface StickyInlineBubbleMetrics {
  /** Vertical offset (px) from the bubble's top to the text's sticky dock top (`text.layout.y`). */
  textOffset: number;
  /** Measured height (px) of the inline user-message bubble (excluding trailing metadata). */
  bubbleHeight: number;
}

export interface StickyLastMessageMotion {
  /** Negative pixel offset as the next user message pushes this bubble upward. */
  translateY: number;
  /** Extra clip height (px) above the 2-line cap so a taller bubble unfolds seamlessly into its inline spot. */
  extraHeight: number;
  /** 0..1 opacity for the bottom overflow fade (0 when unfolded flush at restTop, 1 when collapsed). */
  fadeOpacity: number;
  /** 0..1 opacity for the floating drop shadow (0 while flush with inline bottom, 1 once floating over content). */
  shadowOpacity: number;
  /** 0..1 opacity for the top gap scrim (0 at restTop and once pushed above y=0, 1 while docked). */
  scrimOpacity: number;
}

export type StickyMotionOpacityChannel = "fadeOpacity" | "shadowOpacity" | "scrimOpacity";

export const DEFAULT_STICKY_MOTION: StickyLastMessageMotion = Object.freeze({
  translateY: 0,
  extraHeight: 0,
  fadeOpacity: 1,
  shadowOpacity: 1,
  scrimOpacity: 1,
});

export interface StickyLastMessageState {
  message: StickyLastMessage | null;
  motion: StickyLastMessageMotion;
}

export const EMPTY_STICKY_STATE: StickyLastMessageState = Object.freeze({
  message: null,
  motion: DEFAULT_STICKY_MOTION,
});

export interface StickyLastMessageStore {
  setFrame: (next: StickyLastMessageState) => void;
  getMessage: () => StickyLastMessage | null;
  getMotion: () => StickyLastMessageMotion;
  subscribeMessage: (listener: () => void) => () => void;
  subscribeMotion: (listener: (motion: StickyLastMessageMotion) => void) => () => void;
  setHeight: (messageId: string, height: number) => void;
  getHeight: (messageId: string) => number;
  subscribeHeight: (listener: () => void) => () => void;
  setInlineMetrics: (messageId: string, metrics: StickyInlineBubbleMetrics) => void;
  getInlineMetrics: (messageId: string) => StickyInlineBubbleMetrics | undefined;
  subscribeInlineMetrics: (listener: () => void) => () => void;
  setMountedId: (messageId: string) => void;
  clearMountedId: (messageId: string) => void;
  getMountedId: () => string | null;
  subscribeMountedId: (listener: (messageId: string | null) => void) => () => void;
}

function isRestartMessage(text: string, clientMessageId?: string, resumePrompt?: string): boolean {
  const tasks = text.indexOf("\n\nThese background tasks were running and have stopped:\n- ");
  const prompt = tasks === -1 ? text : text.slice(0, tasks);
  // A short custom prompt like "Continue" can also be a real client submission.
  return (
    prompt === DEFAULT_RESUME_PROMPT ||
    (!clientMessageId && !!resumePrompt && prompt === resumePrompt)
  );
}

function toStickyAnchor(
  item: StreamItem,
  aboveWindow: boolean,
  resumePrompt?: string,
): StickyUserMessageAnchor | null {
  if (item.kind !== "user_message" || item.sender) return null;
  const hasMedia =
    (item.images !== undefined && item.images.length > 0) ||
    (item.attachments !== undefined && item.attachments.length > 0);
  const text = item.text.trim();
  if (!hasMedia && isRestartMessage(text, item.clientMessageId, resumePrompt)) return null;
  return {
    id: item.id,
    messageId: getStreamItemMessageId(item),
    text,
    aboveWindow,
    ...(hasMedia ? { hasMedia: true } : {}),
  };
}

export function collectUserMessageAnchorsFromItems(
  items: readonly StreamItem[],
  historyWindowStart: number,
  resumePrompt?: string,
): StickyUserMessageAnchor[] {
  const anchors: StickyUserMessageAnchor[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const anchor = item && toStickyAnchor(item, index < historyWindowStart, resumePrompt);
    if (anchor) anchors.push(anchor);
  }
  return anchors;
}

export function combineStickyUserMessageAnchors(
  tailAnchors: readonly StickyUserMessageAnchor[],
  head: readonly StreamItem[],
  resumePrompt?: string,
): readonly StickyUserMessageAnchor[] {
  let headAnchors: StickyUserMessageAnchor[] | null = null;
  for (const item of head) {
    const anchor = toStickyAnchor(item, false, resumePrompt);
    if (anchor) {
      if (!headAnchors) headAnchors = [];
      headAnchors.push(anchor);
    }
  }
  return headAnchors ? [...tailAnchors, ...headAnchors] : tailAnchors;
}

function clampUnit(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function resolveEffectiveDockTop(bounds: StickyAnchorBounds, stickyHeight: number): number {
  const rawDockTop = bounds.dockTop ?? bounds.top;
  if (bounds.bottom === null) {
    return rawDockTop;
  }
  // When images or attachments push the text past MessagePreview's collapsed clip height, never
  // delay docking past the bubble's own bottom leaving the sticky slot.
  const maxDockTop =
    stickyHeight > 0
      ? Math.max(bounds.top, bounds.bottom - stickyHeight)
      : Math.max(bounds.top, bounds.bottom);
  return Math.min(rawDockTop, maxDockTop);
}

function computeStickyMotion(input: {
  bounds: StickyAnchorBounds;
  dockTop: number;
  nextTop: number | null;
  stickyHeight: number;
  restTop: number;
  pushGap: number;
}): StickyLastMessageMotion | null {
  const { bounds, dockTop, nextTop, stickyHeight, restTop, pushGap } = input;
  const scrolledPast = Math.max(0, restTop - dockTop);
  const hasBottom = bounds.bottom !== null && stickyHeight > 0;
  const extraHeight = hasBottom ? Math.max(0, bounds.bottom! - (restTop + stickyHeight)) : 0;
  // When a user expands a multi-screen prompt, keep the inline bubble visible while they are
  // still scrolling through its body; dock once its bottom enters the unfold window.
  if (extraHeight > MAX_UNFOLD_EXTRA_PX) {
    return null;
  }

  const currentHeight = stickyHeight > 0 ? stickyHeight + extraHeight : 0;
  let translateY = 0;
  if (nextTop !== null && currentHeight > 0) {
    const pushStart = restTop + currentHeight + pushGap;
    translateY = Math.min(0, nextTop - pushStart);
    if (restTop + currentHeight + translateY <= OFFSCREEN_HIDE_BOTTOM_PX) {
      return null;
    }
  }

  const fadeOpacity =
    extraHeight > 0
      ? clampUnit(scrolledPast / Math.min(FADE_RAMP_PX, Math.max(1, scrolledPast + extraHeight)))
      : 1;
  const floatDistance = hasBottom
    ? Math.max(0, restTop + stickyHeight - bounds.bottom!)
    : scrolledPast;

  return {
    translateY,
    extraHeight,
    fadeOpacity,
    shadowOpacity: clampUnit(floatDistance / SHADOW_RAMP_PX),
    scrimOpacity: Math.min(
      clampUnit(scrolledPast / SCRIM_RAMP_PX),
      clampUnit(1 + translateY / SCRIM_RAMP_PX),
    ),
  };
}

/**
 * Resolves which user message should stick at the top of the scroll, how much extra height it
 * unfolds to stay flush with its inline bottom edge, and how far the incoming next user message
 * pushes it upward. Walks backwards from the newest anchor and stops at the first anchor at or
 * above `restTop`, so large transcripts inspect minimal rows.
 */
export function resolveStickyPromptFrame(input: {
  anchors: readonly StickyUserMessageAnchor[];
  canScroll: boolean;
  measureAnchorBounds: (anchor: StickyUserMessageAnchor) => StickyAnchorBounds | null;
  getStickyHeight: (messageId: string) => number;
  restTop?: number;
  pushGap?: number;
}): StickyLastMessageState {
  const {
    anchors,
    canScroll,
    measureAnchorBounds,
    getStickyHeight,
    restTop = STICKY_REST_TOP_PX,
    pushGap = STICKY_PUSH_GAP_PX,
  } = input;

  if (!canScroll || anchors.length === 0) {
    return EMPTY_STICKY_STATE;
  }

  let nextTop: number | null = null;
  for (let index = anchors.length - 1; index >= 0; index -= 1) {
    const anchor = anchors[index]!;
    const bounds = anchor.aboveWindow
      ? { top: Number.NEGATIVE_INFINITY, bottom: null }
      : measureAnchorBounds(anchor);
    if (bounds === null) {
      continue;
    }
    if (bounds.top > restTop) {
      nextTop = bounds.top;
      continue;
    }
    if (anchor.text.length === 0) {
      return EMPTY_STICKY_STATE;
    }

    const stickyHeight = getStickyHeight(anchor.id);
    const dockTop = resolveEffectiveDockTop(bounds, stickyHeight);
    if (dockTop > restTop) {
      return EMPTY_STICKY_STATE;
    }

    const motion = computeStickyMotion({
      bounds,
      dockTop,
      nextTop,
      stickyHeight,
      restTop,
      pushGap,
    });
    if (!motion) {
      return EMPTY_STICKY_STATE;
    }
    return {
      message: {
        id: anchor.id,
        messageId: anchor.messageId,
        text: anchor.text,
      },
      motion,
    };
  }

  return EMPTY_STICKY_STATE;
}

/**
 * Projects a native list row's top coordinate into sticky anchor bounds using the inline bubble's
 * measured text offset and bubble height. Defers docking for visible media bubbles until layout
 * reports the text offset so an unmeasured image above the text cannot produce a duplicate box.
 */
export function resolveNativeStickyAnchorBounds(input: {
  anchor: StickyUserMessageAnchor;
  top: number;
  inlineMetrics: StickyInlineBubbleMetrics | undefined;
  isRowVisible: boolean;
}): StickyAnchorBounds {
  const { anchor, top, inlineMetrics, isRowVisible } = input;
  if (inlineMetrics) {
    return {
      top,
      dockTop: top + inlineMetrics.textOffset,
      bottom: top + inlineMetrics.bubbleHeight,
    };
  }
  return {
    top,
    dockTop: anchor.hasMedia && isRowVisible ? Number.POSITIVE_INFINITY : top,
    bottom: null,
  };
}

function sameStickyMessage(
  left: StickyLastMessage | null,
  right: StickyLastMessage | null,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return left.id === right.id && left.messageId === right.messageId && left.text === right.text;
}

function normalizeMotion(motion: StickyLastMessageMotion): StickyLastMessageMotion {
  return {
    translateY: Math.round(motion.translateY * 2) / 2,
    extraHeight: Math.round(motion.extraHeight * 2) / 2,
    fadeOpacity: Math.round(motion.fadeOpacity * 50) / 50,
    shadowOpacity: Math.round(motion.shadowOpacity * 50) / 50,
    scrimOpacity: Math.round(motion.scrimOpacity * 50) / 50,
  };
}

function sameStickyMotion(left: StickyLastMessageMotion, right: StickyLastMessageMotion): boolean {
  return (
    left.translateY === right.translateY &&
    left.extraHeight === right.extraHeight &&
    left.fadeOpacity === right.fadeOpacity &&
    left.shadowOpacity === right.shadowOpacity &&
    left.scrimOpacity === right.scrimOpacity
  );
}

export function createStickyLastMessageStore(): StickyLastMessageStore {
  let message: StickyLastMessage | null = null;
  let motion: StickyLastMessageMotion = DEFAULT_STICKY_MOTION;
  const heightsById = new Map<string, number>();
  const inlineMetricsById = new Map<string, StickyInlineBubbleMetrics>();
  let lastMeasuredHeight = 0;
  let mountedId: string | null = null;
  const messageListeners = new Set<() => void>();
  const motionListeners = new Set<(value: StickyLastMessageMotion) => void>();
  const heightListeners = new Set<() => void>();
  const inlineMetricsListeners = new Set<() => void>();
  const mountedListeners = new Set<(value: string | null) => void>();

  return {
    setFrame(next) {
      const messageChanged = !sameStickyMessage(message, next.message);
      const nextMotion = normalizeMotion(next.motion);
      const motionChanged = !sameStickyMotion(motion, nextMotion);

      if (messageChanged) {
        message = next.message;
      }
      if (motionChanged) {
        motion = nextMotion;
      }
      if (messageChanged) {
        for (const listener of messageListeners) listener();
      }
      if (motionChanged || messageChanged) {
        for (const listener of motionListeners) listener(motion);
      }
    },
    getMessage: () => message,
    getMotion: () => motion,
    subscribeMessage(listener) {
      messageListeners.add(listener);
      return () => {
        messageListeners.delete(listener);
      };
    },
    subscribeMotion(listener) {
      motionListeners.add(listener);
      return () => {
        motionListeners.delete(listener);
      };
    },
    setHeight(id, height) {
      if (height <= 0) return;
      const rounded = Math.round(height);
      lastMeasuredHeight = rounded;
      if (heightsById.get(id) === rounded) return;
      heightsById.set(id, rounded);
      for (const listener of heightListeners) listener();
    },
    getHeight: (id) => heightsById.get(id) ?? lastMeasuredHeight,
    subscribeHeight(listener) {
      heightListeners.add(listener);
      return () => {
        heightListeners.delete(listener);
      };
    },
    setInlineMetrics(id, nextMetrics) {
      if (nextMetrics.bubbleHeight <= 0) return;
      const textOffset = Math.max(0, Math.round(nextMetrics.textOffset));
      const bubbleHeight = Math.round(nextMetrics.bubbleHeight);
      const previous = inlineMetricsById.get(id);
      if (
        previous &&
        previous.textOffset === textOffset &&
        previous.bubbleHeight === bubbleHeight
      ) {
        return;
      }
      inlineMetricsById.set(id, { textOffset, bubbleHeight });
      for (const listener of inlineMetricsListeners) listener();
    },
    getInlineMetrics: (id) => inlineMetricsById.get(id),
    subscribeInlineMetrics(listener) {
      inlineMetricsListeners.add(listener);
      return () => {
        inlineMetricsListeners.delete(listener);
      };
    },
    setMountedId(id) {
      if (mountedId === id) return;
      mountedId = id;
      for (const listener of mountedListeners) listener(mountedId);
    },
    clearMountedId(id) {
      if (mountedId !== id) return;
      mountedId = null;
      for (const listener of mountedListeners) listener(null);
    },
    getMountedId: () => mountedId,
    subscribeMountedId(listener) {
      mountedListeners.add(listener);
      return () => {
        mountedListeners.delete(listener);
      };
    },
  };
}

export const StickyLastMessageStoreContext = createContext<StickyLastMessageStore | null>(null);

export function useStickyLastMessageStoreContext(): StickyLastMessageStore | null {
  return useContext(StickyLastMessageStoreContext);
}

export function useStickyLastMessageStore(agentId: string): StickyLastMessageStore {
  const [owner, setOwner] = useState(() => ({
    agentId,
    store: createStickyLastMessageStore(),
  }));
  if (owner.agentId === agentId) return owner.store;
  const next = { agentId, store: createStickyLastMessageStore() };
  setOwner(next);
  return next.store;
}

export function useStickyLastMessage(store: StickyLastMessageStore): StickyLastMessage | null {
  return useSyncExternalStore(store.subscribeMessage, store.getMessage, store.getMessage);
}
