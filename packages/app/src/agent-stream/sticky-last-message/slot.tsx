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
  capProbe: {
    position: "absolute",
    top: 0,
    left: 0,
    width: 0,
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
  capProbeStyle?: StyleProp<ViewStyle>;
  baseMaxHeight?: number;
  bodyStyle: StyleProp<ViewStyle>;
  onMeasure: (metrics: { baseClipHeight: number; bodyHeight: number }) => void;
  fade: ReactNode;
  children: ReactNode;
}

export function StickyClipBox({
  store,
  messageId,
  capProbeStyle,
  baseMaxHeight = 0,
  bodyStyle,
  onMeasure,
  fade,
  children,
}: StickyClipBoxProps) {
  const baseClipHeightRef = useRef(baseMaxHeight);
  const bodyHeightRef = useRef(0);
  const baseMaxHeightValue = useSharedValue(baseMaxHeight);
  const extraHeight = useSharedValue(store.getMotion().extraHeight);

  useEffect(() => {
    if (baseMaxHeight > 0) {
      baseClipHeightRef.current = baseMaxHeight;
      baseMaxHeightValue.value = baseMaxHeight;
    }
  }, [baseMaxHeight, baseMaxHeightValue]);

  useEffect(() => {
    extraHeight.value = store.getMotion().extraHeight;
    return store.subscribeMotion((next) => {
      extraHeight.value = next.extraHeight;
    });
  }, [extraHeight, messageId, store]);

  const report = useCallback(() => {
    if (baseClipHeightRef.current > 0 && bodyHeightRef.current > 0) {
      onMeasure({
        baseClipHeight: baseClipHeightRef.current,
        bodyHeight: bodyHeightRef.current,
      });
    }
  }, [onMeasure]);

  // Tracks live Appearance font-size updates via Unistyles ShadowRegistry without putting a
  // Unistyles style on Animated.View.
  const handleCapProbeLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextBase = event.nativeEvent.layout.height;
      if (nextBase > 0 && nextBase !== baseClipHeightRef.current) {
        baseClipHeightRef.current = nextBase;
        baseMaxHeightValue.value = nextBase;
        report();
      }
    },
    [baseMaxHeightValue, report],
  );

  const handleBodyLayout = useCallback(
    (event: LayoutChangeEvent) => {
      bodyHeightRef.current = event.nativeEvent.layout.height;
      report();
    },
    [report],
  );

  const animatedClipStyle = useAnimatedStyle(() => ({
    maxHeight:
      baseMaxHeightValue.value > 0 ? baseMaxHeightValue.value + extraHeight.value : undefined,
  }));

  return (
    <Animated.View
      style={[slotStyles.clipOverflow, animatedClipStyle]}
      testID="sticky-last-message-clip"
    >
      <View
        style={[slotStyles.capProbe, capProbeStyle]}
        onLayout={handleCapProbeLayout}
        pointerEvents="none"
      />
      <View style={bodyStyle} onLayout={handleBodyLayout}>
        {children}
      </View>
      {fade}
    </Animated.View>
  );
}
