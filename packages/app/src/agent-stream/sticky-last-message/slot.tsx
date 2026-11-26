import { useCallback, useEffect, useRef, type ReactNode } from "react";
import {
  StyleSheet as RNStyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import type { StickyLastMessageStore, StickyMotionOpacityChannel } from "./model";

const slotStyles = RNStyleSheet.create({
  slot: {
    maxWidth: "100%",
  },
  fill: {
    flex: 1,
  },
  // Native View still clips with "scroll", while letting Yoga measure the child body's full
  // height instead of clamping it to maxHeight (same pattern as MessagePreview).
  clipOverflow: {
    overflow: "scroll",
  },
});

interface StickyMessageSlotProps {
  store: StickyLastMessageStore;
  messageId: string;
  children: ReactNode;
}

/**
 * Drives the push-up offset through a Reanimated shared value on native so scroll-linked
 * handoffs never re-render React.
 */
export function StickyMessageSlot({ store, messageId, children }: StickyMessageSlotProps) {
  const translateY = useSharedValue(store.getMotion().translateY);

  useEffect(() => {
    translateY.value = store.getMotion().translateY;
    return store.subscribeMotion((next) => {
      translateY.value = next.translateY;
    });
  }, [messageId, store, translateY]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  return (
    <Animated.View
      style={[slotStyles.slot, animatedStyle]}
      pointerEvents="box-none"
      testID="sticky-last-message-slot"
    >
      {children}
    </Animated.View>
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

export function StickyMotionOpacity({
  store,
  messageId,
  channel,
  style,
  testID,
  children,
}: StickyMotionOpacityProps) {
  const opacity = useSharedValue(store.getMotion()[channel]);

  useEffect(() => {
    opacity.value = store.getMotion()[channel];
    return store.subscribeMotion((next) => {
      opacity.value = next[channel];
    });
  }, [channel, messageId, opacity, store]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  return (
    <View style={style} pointerEvents="none" testID={testID}>
      <Animated.View style={[slotStyles.fill, animatedStyle]} pointerEvents="none">
        {children}
      </Animated.View>
    </View>
  );
}

interface StickyClipBoxProps {
  store: StickyLastMessageStore;
  messageId: string;
  text: string;
  style: StyleProp<ViewStyle>;
  bodyStyle: StyleProp<ViewStyle>;
  onMeasure: (metrics: { baseClipHeight: number; bodyHeight: number }) => void;
  fade: ReactNode;
  children: ReactNode;
}

export function StickyClipBox({ style, bodyStyle, onMeasure, fade, children }: StickyClipBoxProps) {
  const clipHeightRef = useRef(0);
  const bodyHeightRef = useRef(0);

  const report = useCallback(() => {
    if (clipHeightRef.current > 0 && bodyHeightRef.current > 0) {
      onMeasure({ baseClipHeight: clipHeightRef.current, bodyHeight: bodyHeightRef.current });
    }
  }, [onMeasure]);

  const handleClipLayout = useCallback(
    (event: LayoutChangeEvent) => {
      clipHeightRef.current = event.nativeEvent.layout.height;
      report();
    },
    [report],
  );

  const handleBodyLayout = useCallback(
    (event: LayoutChangeEvent) => {
      bodyHeightRef.current = event.nativeEvent.layout.height;
      report();
    },
    [report],
  );

  return (
    <View
      style={[style, slotStyles.clipOverflow]}
      onLayout={handleClipLayout}
      testID="sticky-last-message-clip"
    >
      <View style={bodyStyle} onLayout={handleBodyLayout}>
        {children}
      </View>
      {fade}
    </View>
  );
}
