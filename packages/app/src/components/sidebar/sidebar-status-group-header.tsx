import { type ReactNode, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { ChevronDown, ChevronRight } from "lucide-react-native";
import { PressHighlight as Pressable } from "@/components/ui/press-highlight";
import { CONTROL_HEIGHTS } from "@/components/ui/control-geometry";
import { isNative, isWeb as platformIsWeb } from "@/constants/platform";
import { densityIconBox, densityIconProps } from "@/styles/density";

/**
 * Status and drawer group headers (Ready to review, Done, Working, Scheduled, Archived) use the
 * small control height rather than a full 44pt touch row, so stacked headers like Scheduled and
 * Archived keep the same compact visual rhythm on touch screens as on desktop.
 */
export const SIDEBAR_STATUS_GROUP_HEADER_HEIGHT = CONTROL_HEIGHTS.sm;

const mutedIconProps = densityIconProps("sm", (theme) => ({
  color: theme.colors.foregroundMuted,
}));
const ThemedChevronDown = withUnistyles(ChevronDown);
const ThemedChevronRight = withUnistyles(ChevronRight);

/** A status group's header row: its icon, swapped for a chevron on hover, its label and count. */
export function SidebarStatusGroupHeader({
  label,
  icon,
  count,
  hoverAction,
  collapsed,
  onToggle,
  hideFocusRing = false,
  testID,
}: {
  label: string;
  icon: ReactNode;
  count: string;
  /** A button shown next to the count on hover, and always on native. */
  hoverAction?: ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  /** Suppresses the web `:focus-visible` outline ring (used by bottom drawers). */
  hideFocusRing?: boolean;
  testID: string;
}) {
  const { t } = useTranslation();
  const [isHovered, setIsHovered] = useState(false);
  const handleHoverIn = useCallback(() => setIsHovered(true), []);
  const handleHoverOut = useCallback(() => setIsHovered(false), []);
  const rowStyle = useMemo(
    () => [styles.row, isHovered && styles.rowHovered, hideFocusRing && styles.rowNoFocusRing],
    [hideFocusRing, isHovered],
  );
  const accessibilityState = useMemo(() => ({ expanded: !collapsed }), [collapsed]);

  return (
    <View onPointerEnter={handleHoverIn} onPointerLeave={handleHoverOut}>
      <Pressable
        accessibilityRole={platformIsWeb ? undefined : "button"}
        accessibilityLabel={t("sidebar.statusGroupAccessibility", { label })}
        accessibilityState={accessibilityState}
        style={rowStyle}
        highlightStyle={readRowPressedStyle}
        onPress={onToggle}
        testID={testID}
      >
        <View style={styles.rowLeft}>
          <View style={styles.leadingVisualSlot}>
            {isHovered ? <GroupChevron collapsed={collapsed} /> : icon}
          </View>
          <View style={styles.titleGroup}>
            <Text style={styles.title} numberOfLines={1}>
              {label}
            </Text>
          </View>
        </View>
        {hoverAction && (isHovered || isNative) ? (
          <View style={styles.hoverActionSlot}>{hoverAction}</View>
        ) : null}
        <Text style={[styles.count, hoverAction ? styles.countBesideAction : null]}>{count}</Text>
      </Pressable>
    </View>
  );
}

function GroupChevron({ collapsed }: { collapsed: boolean }) {
  if (collapsed) {
    return <ThemedChevronRight uniProps={mutedIconProps} />;
  }
  return <ThemedChevronDown uniProps={mutedIconProps} />;
}

// Read at press time: the sidebar outlives appearance changes, so this row may not have rendered
// since the theme changed.
function readRowPressedStyle() {
  return styles.rowPressed;
}

const styles = StyleSheet.create((theme) => ({
  row: {
    minHeight: SIDEBAR_STATUS_GROUP_HEADER_HEIGHT,
    paddingVertical: theme.spacing[1],
    paddingHorizontal: theme.spacing[2],
    borderRadius: theme.borderRadius.lg,
    marginBottom: theme.spacing[0.5],
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[2],
    userSelect: "none",
  },
  rowHovered: {
    backgroundColor: theme.colors.surfaceSidebarHover,
  },
  rowNoFocusRing: {
    outlineWidth: 0,
    outlineColor: "transparent",
  },
  rowPressed: {
    backgroundColor: theme.colors.surface2,
  },
  rowLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flex: 1,
    minWidth: 0,
  },
  leadingVisualSlot: {
    position: "relative",
    width: densityIconBox("md"),
    height: densityIconBox("md"),
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  titleGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    flex: 1,
    minWidth: 0,
  },
  title: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    fontWeight: "400",
    minWidth: 0,
    flexShrink: 1,
  },
  // No height of its own, so a button taller than the row overhangs it instead of growing it.
  // On phones the action gets its own column: a gap, and a count column wide enough for three
  // digits, so it doesn't shift with the count.
  hoverActionSlot: {
    height: 0,
    justifyContent: "center",
    marginRight: { xs: theme.spacing[3], md: 0 },
  },
  countBesideAction: {
    minWidth: { xs: 32, md: 0 },
    textAlign: "right",
  },
  count: {
    color: theme.colors.foregroundExtraMuted,
    fontSize: { xs: theme.fontSize.base, md: theme.fontSize.sm },
    fontVariant: ["tabular-nums"],
    paddingRight: theme.spacing[1],
  },
}));
