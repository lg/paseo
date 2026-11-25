import { useState, useSyncExternalStore } from "react";
import { getStreamItemMessageId, type StreamItem, type UserMessageItem } from "@/types/stream";

export interface StickyLastMessage {
  id: string;
  messageId: string;
  text: string;
}

export interface StickyLastMessageVisibility {
  set: (value: boolean) => void;
  subscribe: (listener: () => void) => () => void;
  get: () => boolean;
}

/**
 * Find the last message authored by the human user in a stream slice.
 * Agent-to-agent messages carry `sender` and are excluded.
 */
export function findLastUserMessageInItems(items: readonly StreamItem[]): UserMessageItem | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item && item.kind === "user_message" && !item.sender) {
      return item;
    }
  }
  return null;
}

export function resolveStickyLastMessage(input: {
  tailLastUserMessage: UserMessageItem | null;
  head: readonly StreamItem[];
  isTimelineDetached: boolean;
}): StickyLastMessage | null {
  if (input.isTimelineDetached) {
    return null;
  }
  const latest = findLastUserMessageInItems(input.head) ?? input.tailLastUserMessage;
  if (!latest) {
    return null;
  }
  const trimmed = latest.text.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return {
    id: latest.id,
    messageId: getStreamItemMessageId(latest),
    text: trimmed,
  };
}

/**
 * Whether the last user message has scrolled past the top of the native LegendList viewport.
 * `topOverlayInset` appears in both content `paddingTop` and the visual top under the floating
 * header, so it cancels out and item coordinates compare directly against `offsetY - headerHeight`.
 */
export function isStickyRowScrolledPastTopNative(input: {
  index: number | undefined;
  position: number | undefined;
  size: number | undefined;
  startIndex: number;
  offsetY: number;
  headerHeight: number;
  trailingAllowance: number;
}): boolean {
  const { index, position, size, startIndex, offsetY, headerHeight, trailingAllowance } = input;
  if (index === undefined) {
    return false;
  }
  if (position !== undefined && size !== undefined) {
    const effectiveSize = Math.max(0, size - Math.min(trailingAllowance, size * 0.4));
    return headerHeight + position + effectiveSize <= offsetY;
  }
  return index < startIndex;
}

export function createStickyLastMessageVisibility(): StickyLastMessageVisibility {
  let value = false;
  const listeners = new Set<() => void>();
  return {
    set: (next) => {
      if (next === value) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: () => value,
  };
}

export function useStickyLastMessageVisibility(agentId: string): StickyLastMessageVisibility {
  const [owner, setOwner] = useState(() => ({
    agentId,
    visibility: createStickyLastMessageVisibility(),
  }));
  if (owner.agentId === agentId) return owner.visibility;
  const next = { agentId, visibility: createStickyLastMessageVisibility() };
  setOwner(next);
  return next.visibility;
}

export function useIsStickyLastMessageVisible(visibility: StickyLastMessageVisibility): boolean {
  return useSyncExternalStore(visibility.subscribe, visibility.get, visibility.get);
}
