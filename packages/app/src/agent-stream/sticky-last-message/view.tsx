import { memo, useCallback, useLayoutEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { CHAT_COLUMN_RAIL_DATASET } from "@/chat-rail";
import {
  FloatingHeaderOverlay,
  useFloatingHeaderOverlayClearance,
} from "@/components/floating-header";
import { EdgeFade } from "@/components/ui/edge-fade";
import { PressHighlight } from "@/components/ui/press-highlight";
import { isWeb } from "@/constants/platform";
import { SPACING } from "@/styles/theme";
import { inlineUnistylesStyle } from "@/styles/unistyles-inline-style";
import {
  STICKY_REST_TOP_PX,
  useStickyLastMessage,
  type StickyLastMessage,
  type StickyLastMessageStore,
} from "./model";
import { StickyClipBox, StickyMessageSlot, StickyMotionOpacity } from "./slot";

const MAX_STICKY_LINES = 2;
const LINE_HEIGHT_MULTIPLIER = 1.4;
const OVERFLOW_TOLERANCE_PX = 1;
const BUBBLE_VERTICAL_PADDING_PX = SPACING[4] * 2;

interface StickyLastMessageBannerProps {
  store: StickyLastMessageStore;
  onJumpToMessage: (messageId: string) => void;
}

export const StickyLastMessageBanner = memo(function StickyLastMessageBanner({
  store,
  onJumpToMessage,
}: StickyLastMessageBannerProps) {
  const message = useStickyLastMessage(store);
  if (!message) {
    return null;
  }
  return (
    <StickyLastMessageSurface message={message} store={store} onJumpToMessage={onJumpToMessage} />
  );
});

function StickyLastMessageSurface({
  message,
  store,
  onJumpToMessage,
}: {
  message: StickyLastMessage;
  store: StickyLastMessageStore;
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
          <StickyMotionOpacity
            store={store}
            messageId={message.id}
            channel="scrimOpacity"
            style={styles.topScrim}
            testID="sticky-last-message-scrim"
          >
            <EdgeFade edge="top" solidFraction={0.4} backdrop="surface0" style={styles.fill} />
          </StickyMotionOpacity>
        ) : null}
        <View style={styles.column} pointerEvents="box-none">
          <StickyMessageSlot store={store} messageId={message.id}>
            <StickyLastMessageBubble
              key={message.id}
              message={message}
              store={store}
              onJumpToMessage={onJumpToMessage}
            />
          </StickyMessageSlot>
        </View>
      </View>
    </FloatingHeaderOverlay>
  );
}

function StickyLastMessageBubble({
  message,
  store,
  onJumpToMessage,
}: {
  message: StickyLastMessage;
  store: StickyLastMessageStore;
  onJumpToMessage: (messageId: string) => void;
}) {
  const { t } = useTranslation();
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [isHighlighted, setIsHighlighted] = useState(false);

  // Publish mounted ownership synchronously before paint so the inline bubble hides and reveals
  // in the exact same paint frame as this sticky copy (zero blink, zero ghost bubble behind it).
  useLayoutEffect(() => {
    store.setMountedId(message.id);
    return () => {
      store.clearMountedId(message.id);
    };
  }, [message.id, store]);

  const handleClipMeasure = useCallback(
    ({ baseClipHeight, bodyHeight }: { baseClipHeight: number; bodyHeight: number }) => {
      if (baseClipHeight <= 0 || bodyHeight <= 0) return;
      setIsOverflowing(bodyHeight > baseClipHeight + OVERFLOW_TOLERANCE_PX);
      const collapsedBubbleHeight =
        Math.min(bodyHeight, baseClipHeight) + BUBBLE_VERTICAL_PADDING_PX;
      store.setHeight(message.id, collapsedBubbleHeight);
    },
    [message.id, store],
  );

  const handlePress = useCallback(() => {
    onJumpToMessage(message.messageId);
  }, [message.messageId, onJumpToMessage]);

  const fadeElement = useMemo(
    () =>
      isOverflowing ? (
        <StickyMotionOpacity
          store={store}
          messageId={message.id}
          channel="fadeOpacity"
          style={styles.fade}
          testID="sticky-last-message-fade"
        >
          <EdgeFade
            edge="bottom"
            solidFraction={0}
            backdrop={isHighlighted ? "surface4" : "surface3"}
            style={styles.fill}
          />
        </StickyMotionOpacity>
      ) : null,
    [isHighlighted, isOverflowing, message.id, store],
  );

  return (
    <View style={styles.bubbleFrame} pointerEvents="box-none">
      <StickyMotionOpacity
        store={store}
        messageId={message.id}
        channel="shadowOpacity"
        style={styles.shadowLayer}
        testID="sticky-last-message-shadow"
      >
        <View style={styles.bubbleShadow} pointerEvents="none" />
      </StickyMotionOpacity>
      <PressHighlight
        style={styles.bubble}
        highlightStyle={styles.bubbleHighlighted}
        onHighlightChange={setIsHighlighted}
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityLabel={t("agentStream.jumpToLastMessage")}
        testID="sticky-last-message"
      >
        <StickyClipBox
          store={store}
          messageId={message.id}
          text={message.text}
          style={styles.clipBox}
          capProbeStyle={styles.clipCapProbe}
          baseMaxHeight={styles.clipBox.maxHeight}
          bodyStyle={styles.body}
          onMeasure={handleClipMeasure}
          fade={fadeElement}
        >
          <Text style={styles.text}>{message.text}</Text>
        </StickyClipBox>
      </PressHighlight>
    </View>
  );
}

const styles = StyleSheet.create((theme) => {
  const lineHeight = Math.round(theme.fontSize.content * LINE_HEIGHT_MULTIPLIER);
  return {
    container: {
      position: "absolute",
      left: 0,
      right: 0,
      zIndex: 2,
      overflow: "hidden",
      paddingTop: STICKY_REST_TOP_PX,
      // Reserve space below the bubble so overflow:hidden clips cleanly at top:0 without
      // cutting off the bubble's bottom shadow.
      paddingBottom: theme.spacing[4],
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
      height: theme.spacing[3],
    },
    fill: {
      flex: 1,
    },
    column: {
      width: "100%",
      maxWidth: theme.contentMaxWidth,
      alignSelf: "center",
      paddingHorizontal: theme.spacing[2],
      flexDirection: "row",
      justifyContent: "flex-end",
    },
    bubbleFrame: {
      position: "relative",
      maxWidth: "100%",
    },
    shadowLayer: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    bubbleShadow: {
      flex: 1,
      backgroundColor: theme.colors.surface3,
      borderRadius: theme.borderRadius["2xl"],
      borderTopRightRadius: theme.borderRadius.sm,
      ...theme.shadow.sm,
    },
    // Matches UserMessage bubble geometry (padding, corner radii, typography) so docking at
    // STICKY_REST_TOP_PX hands off seamlessly in place with zero text shift.
    bubble: {
      backgroundColor: theme.colors.surface3,
      borderRadius: theme.borderRadius["2xl"],
      borderTopRightRadius: theme.borderRadius.sm,
      paddingHorizontal: theme.spacing[4],
      paddingVertical: theme.spacing[4],
      minWidth: 0,
      maxWidth: "100%",
      ...(isWeb ? { cursor: "pointer" as const } : {}),
    },
    bubbleHighlighted: {
      backgroundColor: theme.colors.surface4,
    },
    clipBox: {
      maxHeight: lineHeight * MAX_STICKY_LINES,
    },
    clipCapProbe: {
      height: lineHeight * MAX_STICKY_LINES,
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
