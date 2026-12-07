import { type ReactNode, useContext, useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet as RNStyleSheet, Text, View } from "react-native";
import Animated, { LinearTransition } from "react-native-reanimated";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import Svg, { Circle, Path } from "react-native-svg";
import { isWeb } from "@/constants/platform";
import { SidebarDrawersHeightContext } from "@/components/sidebar/sidebar-drawer-group";
import { useSidebarNoTasksSlide } from "@/components/sidebar/use-sidebar-drawer-slide";
import { LoopingView } from "@/components/ui/looping-view";
import type { LoopMotion } from "@/components/ui/loop-motion";
import { Button } from "@/components/ui/button";
import { useSidebarViewStore } from "@/stores/sidebar-view-store";
import type { Theme } from "@/styles/theme";

/** Matches the bottom drawers' 200ms layout transition on native. */
const NO_TASKS_LAYOUT_TRANSITION = LinearTransition.duration(200);

const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

function SidebarEmptyStateCard({
  testID,
  title,
  description,
  children,
}: {
  testID: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <View style={styles.card} testID={testID}>
      <View style={styles.copy}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.description}>{description}</Text>
      </View>
      <View style={styles.actions}>{children}</View>
    </View>
  );
}

/**
 * What the sidebar's workspace list says when a filter leaves it with no rows.
 *
 * It is a body, not a screen: the list renders it where its groups would go, inside its own
 * scroll and below the section header it already owns. The header carries the display menu's
 * trigger, and an empty state that replaces the list rather than its body takes the header with
 * it — which is how filtering the last row away used to close the menu you were filtering from.
 */
export function SidebarFilterEmptyState() {
  const { t } = useTranslation();
  const clearLabelFilter = useSidebarViewStore((state) => state.clearLabelFilter);

  return (
    <SidebarEmptyStateCard
      testID="sidebar-filter-empty-state"
      title={t("sidebar.filterEmpty.title")}
      description={t("sidebar.filterEmpty.description")}
    >
      <Button
        variant="secondary"
        size="sm"
        style={styles.action}
        textStyle={styles.actionText}
        onPress={clearLabelFilter}
      >
        {t("sidebar.filterEmpty.clear")}
      </Button>
    </SidebarEmptyStateCard>
  );
}

/**
 * What the top of the sidebar says when no workspace has a task in a status group. The drawers
 * still sit at the bottom, and this message slides to stay centered in the room above them.
 */
export function SidebarNoTasksEmptyState() {
  const { t } = useTranslation();
  const drawersHeight = useContext(SidebarDrawersHeightContext);
  const contentRef = useRef<View>(null);
  const animateNativeLayout = useSidebarNoTasksSlide(contentRef, drawersHeight);

  const content = (
    <>
      <ThemedSunshine uniProps={mutedColorMapping} />
      <Text style={styles.noTasksText}>{t("sidebar.noTasks.title")}</Text>
    </>
  );

  return (
    <View style={styles.noTasks} testID="sidebar-no-tasks-empty-state">
      {isWeb ? (
        <View
          ref={contentRef}
          style={staticStyles.noTasksContent}
          testID="sidebar-no-tasks-content"
        >
          {content}
        </View>
      ) : (
        <Animated.View
          layout={animateNativeLayout ? NO_TASKS_LAYOUT_TRANSITION : undefined}
          style={staticStyles.noTasksContent}
          testID="sidebar-no-tasks-content"
        >
          {content}
        </Animated.View>
      )}
    </View>
  );
}

const SUN_SIZE = 40;
const SUN_CENTER = SUN_SIZE / 2;
// Finer than the icons' 1.5, so the sun reads as a drawing and not a control.
const SUN_STROKE_WIDTH = 1.1;
const SUN_RAYS = Array.from({ length: 12 }, (_, index) => {
  const angle = (index * Math.PI) / 6;
  const outer = index % 2 === 0 ? 17 : 14.5;
  const point = (radius: number) =>
    `${(SUN_CENTER + radius * Math.cos(angle)).toFixed(2)} ${(SUN_CENTER + radius * Math.sin(angle)).toFixed(2)}`;
  return `M${point(10.5)}L${point(outer)}`;
}).join("");
const SPARKLE_PATH = "M5 0Q5.6 4.4 10 5Q5.6 5.6 5 10Q4.4 5.6 0 5Q4.4 4.4 5 0Z";

const RAYS_MOTION: LoopMotion = {
  duration: 16000,
  keyframes: [
    { offset: 0, rotate: 0 },
    { offset: 1, rotate: 360 },
  ],
};
const CORE_MOTION: LoopMotion = {
  duration: 3200,
  keyframes: [
    { offset: 0, scale: 1 },
    { offset: 0.5, scale: 1.12 },
    { offset: 1, scale: 1 },
  ],
};
function twinkle(duration: number, phase: number): LoopMotion {
  return {
    duration,
    phase,
    keyframes: [
      { offset: 0, opacity: 0, scale: 0.3, rotate: 0 },
      { offset: 0.18, opacity: 1, scale: 1, rotate: 45 },
      { offset: 0.36, opacity: 0, scale: 0.3, rotate: 90 },
      { offset: 1, opacity: 0, scale: 0.3, rotate: 90 },
    ],
  };
}
// Out of step and at different speeds, so the twinkles never fall into a pattern.
const SPARKLES = [
  { key: "top-right", motion: twinkle(2400, 0.1), size: 9, top: -2, left: 34 },
  { key: "left", motion: twinkle(2900, 0.45), size: 7, top: 12, left: -9 },
  { key: "bottom-right", motion: twinkle(3300, 0.75), size: 8, top: 33, left: 31 },
];

/** A sun whose rays turn slowly while its core breathes and sparkles twinkle around it. */
function Sunshine({ color }: { color: string }) {
  return (
    <View style={styles.sun}>
      <LoopingView motion={RAYS_MOTION} style={styles.sunLayer}>
        <Svg width={SUN_SIZE} height={SUN_SIZE}>
          <Path
            d={SUN_RAYS}
            stroke={color}
            strokeWidth={SUN_STROKE_WIDTH}
            strokeLinecap="round"
            fill="none"
          />
        </Svg>
      </LoopingView>
      <LoopingView motion={CORE_MOTION} style={styles.sunLayer}>
        <Svg width={SUN_SIZE} height={SUN_SIZE}>
          <Circle
            cx={SUN_CENTER}
            cy={SUN_CENTER}
            r={6.5}
            stroke={color}
            strokeWidth={SUN_STROKE_WIDTH}
            fill="none"
          />
        </Svg>
      </LoopingView>
      {SPARKLES.map((sparkle) => (
        <LoopingView
          key={sparkle.key}
          motion={sparkle.motion}
          style={[styles.sparkle, { top: sparkle.top, left: sparkle.left }]}
        >
          <Svg width={sparkle.size} height={sparkle.size} viewBox="0 0 10 10">
            <Path d={SPARKLE_PATH} fill={color} />
          </Svg>
        </LoopingView>
      ))}
    </View>
  );
}

const ThemedSunshine = withUnistyles(Sunshine);

const staticStyles = RNStyleSheet.create({
  noTasksContent: {
    alignItems: "center",
  },
});

const styles = StyleSheet.create((theme) => ({
  // Fills the list down to the drawers, which pad its end by their height, so centered is the
  // middle of the blank space.
  noTasks: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    opacity: 0.6,
  },
  // Lighter than the text under it.
  sun: {
    width: SUN_SIZE,
    height: SUN_SIZE,
    opacity: 0.65,
    marginBottom: theme.spacing[4],
  },
  sunLayer: {
    position: "absolute",
    top: 0,
    left: 0,
  },
  sparkle: {
    position: "absolute",
  },
  noTasksText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  card: {
    marginTop: theme.spacing[3],
    padding: theme.spacing[4],
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.borderRadius.lg,
  },
  copy: {
    gap: theme.spacing[1],
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing[2],
    marginTop: theme.spacing[4],
  },
  action: {
    maxWidth: "100%",
  },
  actionText: {
    flexShrink: 1,
  },
  title: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.normal,
  },
  description: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
}));
