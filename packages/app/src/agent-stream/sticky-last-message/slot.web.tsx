import { useCallback, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import type {
  StickyLastMessageMotion,
  StickyLastMessageStore,
  StickyMotionOpacityChannel,
} from "./model";

const SLOT_STYLE: CSSProperties = {
  display: "flex",
  maxWidth: "100%",
  willChange: "transform",
};

const CLIP_OVERFLOW_STYLE: ViewStyle = {
  overflow: "hidden",
};

interface StickyMessageSlotProps {
  store: StickyLastMessageStore;
  messageId: string;
  children: ReactNode;
}

/**
 * Applies scroll-driven push offsets directly to the DOM element so the sticky bubble moves
 * in the exact scroll paint frame without triggering React renders.
 */
export function StickyMessageSlot({ store, messageId, children }: StickyMessageSlotProps) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const apply = (motion: StickyLastMessageMotion) => {
      const node = ref.current;
      if (!node) return;
      node.style.transform = motion.translateY === 0 ? "" : `translateY(${motion.translateY}px)`;
    };
    apply(store.getMotion());
    return store.subscribeMotion(apply);
  }, [messageId, store]);

  return (
    <div ref={ref} style={SLOT_STYLE} data-testid="sticky-last-message-slot">
      {children}
    </div>
  );
}

interface StickyMotionOpacityProps {
  store: StickyLastMessageStore;
  messageId: string;
  channel: StickyMotionOpacityChannel;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  children: ReactNode;
}

/** Drives opacity directly on the DOM node during scroll without React re-renders. */
export function StickyMotionOpacity({
  store,
  messageId,
  channel,
  style,
  testID,
  children,
}: StickyMotionOpacityProps) {
  const ref = useRef<View>(null);

  useLayoutEffect(() => {
    const apply = (motion: StickyLastMessageMotion) => {
      const node = ref.current as unknown as HTMLElement | null;
      if (!node) return;
      node.style.opacity = String(motion[channel]);
    };
    apply(store.getMotion());
    return store.subscribeMotion(apply);
  }, [channel, messageId, store]);

  useLayoutEffect(() => {
    const node = ref.current as unknown as HTMLElement | null;
    if (!node) return;
    node.style.opacity = String(store.getMotion()[channel]);
  });

  return (
    <View ref={ref} style={style} pointerEvents="none" testID={testID}>
      {children}
    </View>
  );
}

interface StickyClipBoxProps {
  store: StickyLastMessageStore;
  messageId: string;
  text: string;
  style: StyleProp<ViewStyle>;
  capProbeStyle?: StyleProp<ViewStyle>;
  baseMaxHeight?: number;
  bodyStyle: StyleProp<ViewStyle>;
  onMeasure: (metrics: { baseClipHeight: number; bodyHeight: number }) => void;
  fade: ReactNode;
  children: ReactNode;
}

/**
 * Clips the sticky bubble text to the base 2-line maxHeight plus any scroll-linked `extraHeight`
 * while unfolding back into the inline bubble, updating DOM maxHeight synchronously on scroll.
 */
export function StickyClipBox({
  store,
  messageId,
  text,
  style,
  bodyStyle,
  onMeasure,
  fade,
  children,
}: StickyClipBoxProps) {
  const clipRef = useRef<View>(null);
  const bodyRef = useRef<View>(null);
  const baseMaxHeightRef = useRef(0);

  useLayoutEffect(() => {
    void text;
    const clipEl = clipRef.current as unknown as HTMLElement | null;
    const bodyEl = bodyRef.current as unknown as HTMLElement | null;
    if (!clipEl || !bodyEl) return;

    if (baseMaxHeightRef.current === 0) {
      const parsedMaxHeight = Number.parseFloat(window.getComputedStyle(clipEl).maxHeight);
      baseMaxHeightRef.current =
        Number.isFinite(parsedMaxHeight) && parsedMaxHeight > 0
          ? parsedMaxHeight
          : clipEl.getBoundingClientRect().height;
    }

    const baseClipHeight = baseMaxHeightRef.current;
    const bodyHeight = bodyEl.getBoundingClientRect().height;
    onMeasure({ baseClipHeight, bodyHeight });

    const apply = (motion: StickyLastMessageMotion) => {
      const base = baseMaxHeightRef.current;
      if (base <= 0) return;
      clipEl.style.maxHeight = `${base + motion.extraHeight}px`;
    };
    apply(store.getMotion());
    return store.subscribeMotion(apply);
  }, [messageId, onMeasure, store, text]);

  // Re-assert imperative maxHeight if a parent re-render (e.g. hover highlight) re-applies styles.
  useLayoutEffect(() => {
    const clipEl = clipRef.current as unknown as HTMLElement | null;
    const base = baseMaxHeightRef.current;
    if (!clipEl || base <= 0) return;
    clipEl.style.maxHeight = `${base + store.getMotion().extraHeight}px`;
  });

  const handleBodyLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const baseClipHeight = baseMaxHeightRef.current;
      if (baseClipHeight > 0) {
        onMeasure({ baseClipHeight, bodyHeight: event.nativeEvent.layout.height });
      }
    },
    [onMeasure],
  );

  return (
    <View ref={clipRef} style={[style, CLIP_OVERFLOW_STYLE]} testID="sticky-last-message-clip">
      <View ref={bodyRef} style={bodyStyle} onLayout={handleBodyLayout}>
        {children}
      </View>
      {fade}
    </View>
  );
}
