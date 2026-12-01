import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Keyboard, type LayoutChangeEvent, StyleSheet as RNStyleSheet, View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { isNative } from "@/constants/platform";

export type AgentFooterMode = "composer" | "archived-workspace" | "archived-agent" | "none";

export const COMPOSER_ARCHIVE_EXIT_MS = 180;
export const COMPOSER_ARCHIVE_ENTER_MS = 240;

const EXIT_OFFSET_Y = 64;
const ENTER_OFFSET_Y = 48;
const EXIT_TIMING = {
  duration: COMPOSER_ARCHIVE_EXIT_MS,
  easing: Easing.in(Easing.cubic),
};
const ENTER_TIMING = {
  duration: COMPOSER_ARCHIVE_ENTER_MS,
  easing: Easing.bezier(0.22, 1, 0.36, 1),
};

export function resolveAgentFooterMode(input: {
  agentId?: string;
  isWorkspaceArchiveSettling: boolean;
  showArchivedWorkspaceCallout: boolean;
  archivedAt: Date | null;
  isArchivingCurrentAgent: boolean;
}): AgentFooterMode {
  if (!input.agentId) return "none";
  if (!input.isWorkspaceArchiveSettling && input.showArchivedWorkspaceCallout) {
    return "archived-workspace";
  }
  if (!input.isWorkspaceArchiveSettling && input.archivedAt) {
    return "archived-agent";
  }
  if (!input.isWorkspaceArchiveSettling && input.isArchivingCurrentAgent) {
    return "none";
  }
  return "composer";
}

function isCalloutFooterMode(mode: AgentFooterMode): boolean {
  return mode === "archived-workspace" || mode === "archived-agent";
}

/**
 * Only transitions between the live composer and an archived callout animate vertically;
 * cold loads, agent switches, and callout-to-callout changes swap immediately.
 */
export function shouldAnimateAgentFooterSwap(from: AgentFooterMode, to: AgentFooterMode): boolean {
  if (from === to) return false;
  return (
    (from === "composer" && isCalloutFooterMode(to)) ||
    (isCalloutFooterMode(from) && to === "composer")
  );
}

type TransitionPhase = "idle" | "exiting" | "entering";

interface TransitionState {
  agentKey: string;
  renderedMode: AgentFooterMode;
  phase: TransitionPhase;
}

/**
 * Choreographs archiving and unarchiving at the bottom of the chat pane: the outgoing
 * composer (or callout) slides down out of view, then the incoming Unarchive box (or
 * composer) slides up into place while easing any height delta smoothly.
 */
export function ComposerArchiveTransition({
  agentKey,
  targetMode,
  fullscreen = false,
  onBeforeSwap,
  renderSlot,
}: {
  agentKey: string;
  targetMode: AgentFooterMode;
  /** Fills the dock's fullscreen slot instead of sizing to inline content. */
  fullscreen?: boolean;
  onBeforeSwap?: () => void;
  renderSlot: (mode: AgentFooterMode) => ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const [transition, setTransition] = useState<TransitionState>(() => ({
    agentKey,
    renderedMode: targetMode,
    phase: "idle",
  }));

  const translateY = useSharedValue(0);
  const opacity = useSharedValue(1);
  // -1 means unlocked (use natural layout height).
  const lockedMinHeight = useSharedValue(-1);

  const measuredHeightRef = useRef(0);
  const exitingHeightRef = useRef(0);
  const hasAnimatedEnterHeightRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generationRef = useRef(0);
  const targetModeRef = useRef(targetMode);
  targetModeRef.current = targetMode;
  const onBeforeSwapRef = useRef(onBeforeSwap);
  onBeforeSwapRef.current = onBeforeSwap;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const resetVisuals = useCallback(() => {
    cancelAnimation(translateY);
    cancelAnimation(opacity);
    cancelAnimation(lockedMinHeight);
    translateY.value = 0;
    opacity.value = 1;
    lockedMinHeight.value = -1;
    hasAnimatedEnterHeightRef.current = false;
  }, [lockedMinHeight, opacity, translateY]);

  useEffect(() => () => clearTimer(), [clearTimer]);

  // Reset immediately when switching conversations or when reduced motion is enabled.
  useLayoutEffect(() => {
    if (transition.agentKey !== agentKey) {
      generationRef.current += 1;
      clearTimer();
      resetVisuals();
      setTransition({ agentKey, renderedMode: targetMode, phase: "idle" });
      return;
    }

    if (targetMode === transition.renderedMode) {
      if (transition.phase === "exiting") {
        // Target reverted mid-exit (e.g. archive undone): ease the outgoing view back in.
        generationRef.current += 1;
        clearTimer();
        translateY.value = withTiming(0, ENTER_TIMING);
        opacity.value = withTiming(1, ENTER_TIMING);
        lockedMinHeight.value = -1;
        setTransition({ agentKey, renderedMode: targetMode, phase: "idle" });
      }
      return;
    }

    if (reduceMotion || !shouldAnimateAgentFooterSwap(transition.renderedMode, targetMode)) {
      generationRef.current += 1;
      clearTimer();
      resetVisuals();
      onBeforeSwapRef.current?.();
      setTransition({ agentKey, renderedMode: targetMode, phase: "idle" });
      return;
    }

    if (transition.phase === "exiting") {
      // Already sliding down toward the latest `targetModeRef.current`.
      return;
    }

    const generation = ++generationRef.current;
    clearTimer();
    if (isNative && transition.renderedMode === "composer") {
      Keyboard.dismiss();
    }

    const currentHeight = measuredHeightRef.current;
    exitingHeightRef.current = currentHeight;
    if (currentHeight > 0) {
      lockedMinHeight.value = currentHeight;
    }
    hasAnimatedEnterHeightRef.current = false;

    setTransition({ agentKey, renderedMode: transition.renderedMode, phase: "exiting" });
    translateY.value = withTiming(EXIT_OFFSET_Y, EXIT_TIMING);
    opacity.value = withTiming(0, EXIT_TIMING);

    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (generationRef.current !== generation) return;
      const nextMode = targetModeRef.current;
      onBeforeSwapRef.current?.();
      setTransition({ agentKey, renderedMode: nextMode, phase: "entering" });
    }, COMPOSER_ARCHIVE_EXIT_MS);
  }, [
    agentKey,
    clearTimer,
    lockedMinHeight,
    opacity,
    reduceMotion,
    resetVisuals,
    targetMode,
    transition.agentKey,
    transition.phase,
    transition.renderedMode,
    translateY,
  ]);

  // Prime and launch the upward enter animation right before the incoming slot paints.
  useLayoutEffect(() => {
    if (transition.phase !== "entering") return;
    const generation = ++generationRef.current;
    clearTimer();
    cancelAnimation(translateY);
    cancelAnimation(opacity);
    translateY.value = withSequence(
      withTiming(ENTER_OFFSET_Y, { duration: 0 }),
      withTiming(0, ENTER_TIMING),
    );
    opacity.value = withSequence(withTiming(0, { duration: 0 }), withTiming(1, ENTER_TIMING));

    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (generationRef.current !== generation) return;
      lockedMinHeight.value = -1;
      hasAnimatedEnterHeightRef.current = false;
      setTransition((current) =>
        current.phase === "entering" ? { ...current, phase: "idle" } : current,
      );
    }, COMPOSER_ARCHIVE_ENTER_MS);
  }, [clearTimer, lockedMinHeight, opacity, transition.phase, transition.renderedMode, translateY]);

  const isAnimating = transition.phase !== "idle";
  const fillFullscreen = fullscreen && transition.renderedMode === "composer" && !isAnimating;

  const handleContentLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (fillFullscreen) return;
      const nextHeight = event.nativeEvent.layout.height;
      if (nextHeight <= 0) return;
      measuredHeightRef.current = nextHeight;
      if (
        transition.phase === "entering" &&
        !hasAnimatedEnterHeightRef.current &&
        exitingHeightRef.current > 0
      ) {
        hasAnimatedEnterHeightRef.current = true;
        lockedMinHeight.value = withTiming(nextHeight, ENTER_TIMING);
      }
    },
    [fillFullscreen, lockedMinHeight, transition.phase],
  );

  const outerAnimatedStyle = useAnimatedStyle(() =>
    lockedMinHeight.value >= 0 ? { minHeight: lockedMinHeight.value } : {},
  );
  const innerAnimatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  const dataSet = useMemo(
    () => ({ phase: transition.phase, mode: transition.renderedMode }),
    [transition.phase, transition.renderedMode],
  );
  const content = renderSlot(transition.renderedMode);
  if (content === null && !isAnimating) {
    return null;
  }

  return (
    <Animated.View
      style={[
        staticStyles.outer,
        fillFullscreen && staticStyles.fullscreenFill,
        isAnimating ? staticStyles.outerClipped : staticStyles.outerVisible,
        outerAnimatedStyle,
      ]}
      pointerEvents={transition.phase === "exiting" ? "none" : "auto"}
      testID="composer-archive-transition"
      dataSet={dataSet}
    >
      <Animated.View
        style={[
          staticStyles.inner,
          fillFullscreen && staticStyles.fullscreenFill,
          innerAnimatedStyle,
        ]}
      >
        <View
          style={[staticStyles.measure, fillFullscreen && staticStyles.fullscreenFill]}
          onLayout={handleContentLayout}
        >
          {content}
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const staticStyles = RNStyleSheet.create({
  outer: {
    width: "100%",
    flexShrink: 1,
    justifyContent: "flex-end",
  },
  outerClipped: {
    overflow: "hidden",
  },
  outerVisible: {
    overflow: "visible",
  },
  inner: {
    width: "100%",
    flexShrink: 1,
  },
  measure: {
    width: "100%",
    flexShrink: 1,
  },
  fullscreenFill: {
    flex: 1,
    minHeight: 0,
  },
});
