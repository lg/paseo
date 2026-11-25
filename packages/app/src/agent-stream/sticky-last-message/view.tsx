import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  StyleSheet as RNStyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
} from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { CHAT_COLUMN_RAIL_DATASET } from "@/chat-rail";
import {
  FloatingHeaderOverlay,
  useFloatingHeaderOverlayClearance,
} from "@/components/floating-header";
import { EdgeFade } from "@/components/ui/edge-fade";
import { PressHighlight } from "@/components/ui/press-highlight";
import { isNative, isWeb } from "@/constants/platform";
import { inlineUnistylesStyle } from "@/styles/unistyles-inline-style";
import {
  useIsStickyLastMessageVisible,
  type StickyLastMessage,
  type StickyLastMessageVisibility,
} from "./model";

const MAX_STICKY_LINES = 3;
const LINE_HEIGHT_MULTIPLIER = 1.4;
const OVERFLOW_TOLERANCE_PX = 1;

// Keep entry/exit animations off on Android due to RN dispatchDraw crashes
// tracked in react-native-reanimated#8422.
const shouldDisableEntryExitAnimations = Platform.OS === "android";
const stickyFadeIn = shouldDisableEntryExitAnimations ? undefined : FadeIn.duration(150);
const stickyFadeOut = shouldDisableEntryExitAnimations ? undefined : FadeOut.duration(150);

// Native View still clips with "scroll", while letting Yoga measure the child body's full
// height instead of clamping it to maxHeight (same pattern as MessagePreview).
const clipOverflowStyle: ViewStyle = {
  overflow: isNative ? "scroll" : "hidden",
};

interface StickyLastMessageBannerProps {
  message: StickyLastMessage | null;
  visibility: StickyLastMessageVisibility;
  onJumpToMessage: (messageId: string) => void;
}

export const StickyLastMessageBanner = memo(function StickyLastMessageBanner({
  message,
  visibility,
  onJumpToMessage,
}: StickyLastMessageBannerProps) {
  const isVisible = useIsStickyLastMessageVisible(visibility);
  if (!isVisible || !message) {
    return null;
  }
  return <StickyLastMessageSurface message={message} onJumpToMessage={onJumpToMessage} />;
});

function StickyLastMessageSurface({
  message,
  onJumpToMessage,
}: {
  message: StickyLastMessage;
  onJumpToMessage: (messageId: string) => void;
}) {
  const floatingHeaderClearance = useFloatingHeaderOverlayClearance();
  const containerStyle = useMemo(
    () => [styles.container, inlineUnistylesStyle({ top: floatingHeaderClearance })],
    [floatingHeaderClearance],
  );

  return (
    <FloatingHeaderOverlay>
      <View style={containerStyle} dataSet={CHAT_COLUMN_RAIL_DATASET} pointerEvents="box-none">
        {floatingHeaderClearance === 0 ? (
          <EdgeFade edge="top" solidFraction={0.35} backdrop="surface0" style={styles.topScrim} />
        ) : null}
        <View style={styles.column} pointerEvents="box-none">
          <Animated.View
            entering={stickyFadeIn}
            exiting={stickyFadeOut}
            style={animatedStyles.slot}
            pointerEvents="box-none"
          >
            <StickyLastMessageBubble message={message} onJumpToMessage={onJumpToMessage} />
          </Animated.View>
        </View>
      </View>
    </FloatingHeaderOverlay>
  );
}

function StickyLastMessageBubble({
  message,
  onJumpToMessage,
}: {
  message: StickyLastMessage;
  onJumpToMessage: (messageId: string) => void;
}) {
  const { t } = useTranslation();
  const clipRef = useRef<View>(null);
  const bodyRef = useRef<View>(null);
  const clipHeightRef = useRef(0);
  const bodyHeightRef = useRef(0);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [isHighlighted, setIsHighlighted] = useState(false);

  const applyMeasuredHeights = useCallback((clipHeight: number, bodyHeight: number) => {
    if (clipHeight > 0) clipHeightRef.current = clipHeight;
    if (bodyHeight > 0) bodyHeightRef.current = bodyHeight;
    if (clipHeightRef.current > 0 && bodyHeightRef.current > 0) {
      setIsOverflowing(bodyHeightRef.current > clipHeightRef.current + OVERFLOW_TOLERANCE_PX);
    }
  }, []);

  // Measure synchronously in the commit that mounts or updates the text so the first frame
  // already paints the fade when the message exceeds 3 lines.
  useLayoutEffect(() => {
    void message.text;
    const clip = clipRef.current;
    const body = bodyRef.current;
    if (!clip || !body) return;
    applyMeasuredHeights(clip.getBoundingClientRect().height, body.getBoundingClientRect().height);
  }, [applyMeasuredHeights, message.text]);

  const handleClipLayout = useCallback(
    (event: LayoutChangeEvent) => {
      applyMeasuredHeights(event.nativeEvent.layout.height, bodyHeightRef.current);
    },
    [applyMeasuredHeights],
  );

  const handleBodyLayout = useCallback(
    (event: LayoutChangeEvent) => {
      applyMeasuredHeights(clipHeightRef.current, event.nativeEvent.layout.height);
    },
    [applyMeasuredHeights],
  );

  const handlePress = useCallback(() => {
    onJumpToMessage(message.messageId);
  }, [message.messageId, onJumpToMessage]);

  return (
    <PressHighlight
      style={styles.bubble}
      highlightStyle={styles.bubbleHighlighted}
      onHighlightChange={setIsHighlighted}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={t("agentStream.jumpToLastMessage")}
      testID="sticky-last-message"
    >
      <View ref={clipRef} style={[styles.clipBox, clipOverflowStyle]} onLayout={handleClipLayout}>
        <View ref={bodyRef} style={styles.body} onLayout={handleBodyLayout}>
          <Text style={styles.text}>{message.text}</Text>
        </View>
        {isOverflowing ? (
          <EdgeFade
            edge="bottom"
            solidFraction={0}
            backdrop={isHighlighted ? "surface4" : "surface3"}
            style={styles.fade}
            testID="sticky-last-message-fade"
          />
        ) : null}
      </View>
    </PressHighlight>
  );
}

const animatedStyles = RNStyleSheet.create({
  slot: {
    maxWidth: "100%",
  },
});

const styles = StyleSheet.create((theme) => {
  const lineHeight = Math.round(theme.fontSize.content * LINE_HEIGHT_MULTIPLIER);
  return {
    container: {
      position: "absolute",
      left: 0,
      right: 0,
      zIndex: 2,
      paddingTop: theme.spacing[2],
      paddingHorizontal: isWeb
        ? {
            xs: theme.spacing[2],
            md: theme.spacing[4],
          }
        : {
            xs: theme.spacing[3],
            md: theme.spacing[4],
          },
    },
    topScrim: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: theme.spacing[8],
    },
    column: {
      width: "100%",
      maxWidth: theme.contentMaxWidth,
      alignSelf: "center",
      paddingHorizontal: theme.spacing[2],
      flexDirection: "row",
      justifyContent: "flex-end",
    },
    bubble: {
      backgroundColor: theme.colors.surface3,
      borderRadius: theme.borderRadius["2xl"],
      borderTopRightRadius: theme.borderRadius.sm,
      borderWidth: theme.borderWidth[1],
      borderColor: theme.colors.border,
      paddingHorizontal: theme.spacing[4],
      paddingVertical: theme.spacing[2],
      minWidth: 0,
      maxWidth: "100%",
      ...theme.shadow.sm,
      ...(isWeb ? { cursor: "pointer" as const } : {}),
    },
    bubbleHighlighted: {
      backgroundColor: theme.colors.surface4,
    },
    clipBox: {
      maxHeight: lineHeight * MAX_STICKY_LINES,
    },
    body: {
      flexShrink: 0,
    },
    text: {
      color: theme.colors.foreground,
      fontSize: theme.fontSize.content,
      lineHeight,
      ...(isWeb ? { overflowWrap: "anywhere" as const } : {}),
    },
    fade: {
      position: "absolute",
      bottom: 0,
      left: 0,
      right: 0,
      height: Math.round(lineHeight * 1.25),
    },
  };
});
