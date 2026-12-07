import {
  type ComponentType,
  createContext,
  Fragment,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  type LayoutChangeEvent,
  Pressable,
  type PressableStateCallbackType,
  ScrollView,
  Text,
  View,
} from "react-native";
import { StyleSheet as RNStyleSheet } from "react-native";
import Animated, { LinearTransition, useAnimatedReaction } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isWeb } from "@/constants/platform";
import { useKeyboardShift } from "@/keyboard/shift";
import { SidebarDrawerRows } from "@/components/sidebar/sidebar-row-flipper";
import {
  SIDEBAR_STATUS_GROUP_HEADER_HEIGHT,
  SidebarStatusGroupHeader,
} from "@/components/sidebar/sidebar-status-group-header";
import { useSidebarDrawerSlide } from "@/components/sidebar/use-sidebar-drawer-slide";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { HOST_BADGE_ICON_SIZE } from "@/hosts/host-badge";
import type { SidebarSurfaceBackdrop } from "@/styles/surface-backdrop";
import { ICON_SIZE, SPACING, type Theme } from "@/styles/theme";

/** Rows an open group keeps when the sidebar is too short for all of them. */
const MIN_VISIBLE_ROWS = 2;
const ROW_LINE_HEIGHT = 20;
/** The optional second line under a row's label. */
const DETAIL_LINE_HEIGHT = 16;
const DAY_LABEL_LINE_HEIGHT = 12;
/** The day pill's vertical padding plus its 1px border. */
const DAY_PILL_INSET_Y = 2;
/** How far below the top of a day divider its line is: half the pill, which sits on the line. */
const DAY_LINE_TOP = DAY_LABEL_LINE_HEIGHT / 2 + DAY_PILL_INSET_Y;
/** A row action button's 14px icon plus its padding. */
export const ACTION_BUTTON_SIZE = 18;
const ACTION_BUTTON_GAP = 2;

/** How short an open group gets: its header, as tall as `headerHeight`, over its first rows. */
function expandedMinHeight(headerHeight: number, minRows: number): number {
  return headerHeight + SPACING[0.5] + minRows * (ROW_LINE_HEIGHT + SPACING[1] * 2);
}

/** How readily an open group gives up its room. Working shrinks by so little that the others go first. */
function expandedFlexShrink(exclusive: boolean): number {
  return exclusive ? 1 : 0.001;
}

const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);

/** A themed lucide icon, e.g. `withUnistyles(Repeat)`. */
export type SidebarDrawerDetailIcon = ComponentType<{
  size: number;
  uniProps: (theme: Theme) => { color: string };
}>;

/** One item on a row's detail line: an icon and its text, like the meta line on workspace rows. */
export interface SidebarDrawerDetailItem {
  key: string;
  Icon: SidebarDrawerDetailIcon;
  text: string;
  iconTone?: "muted" | "warning";
  /** Keeps its width, up to most of the line, while the other items truncate. */
  keepWidth?: boolean;
  /** Gives up its space before sibling detail items so a long branch does not crush a short host. */
  fill?: boolean;
}
const EMPTY_DETAIL_ITEMS: readonly SidebarDrawerDetailItem[] = [];
const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const warningColorMapping = (theme: Theme) => ({ color: theme.colors.statusDotWarning });

/**
 * Whether the keyboard holds room at the screen's bottom. It follows the room the keyboard takes
 * at its boundaries, so it changes twice per keyboard and never per frame.
 */
function useIsKeyboardUp(): boolean {
  const { layoutShift } = useKeyboardShift();
  const [keyboardUp, setKeyboardUp] = useState(false);
  useAnimatedReaction(
    () => layoutShift.value > 0,
    (up, before) => {
      if (up !== before) scheduleOnRN(setKeyboardUp, up);
    },
    [layoutShift],
  );
  return keyboardUp;
}

/** Height of the pinned drawers stack, so the empty state slides without re-rendering list rows. */
export const SidebarDrawersHeightContext = createContext(0);

/**
 * Pins Working, Scheduled and Archived to the bottom of the sidebar, over the list, which scrolls
 * behind them. `onHeightChange` reports the stack's height, so the list can pad its end by it and
 * scroll its last row clear of the stack.
 *
 * The stack takes up to 70% of the sidebar, or all of it beside a keyboard. Past that, the open
 * groups shrink and scroll inside.
 * Scheduled or Archived gives up its room before Working does.
 * Only the groups paint a background, not the stack, so the list shows through the room a group
 * slides out of instead of a blank band.
 */
export function SidebarDrawers({
  onHeightChange,
  children,
}: {
  onHeightChange: (height: number) => void;
  children: ReactNode;
}) {
  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => onHeightChange(event.nativeEvent.layout.height),
    [onHeightChange],
  );
  // A keyboard takes its height off the sidebar's end, which on a short screen leaves the stack's
  // usual share too small for its headers, and they'd run on under the keyboard.
  const keyboardUp = useIsKeyboardUp();
  const style = useMemo(
    () => [styles.drawers, keyboardUp && styles.drawersBesideKeyboard],
    [keyboardUp],
  );
  return (
    <View style={style} onLayout={handleLayout} testID="sidebar-drawers">
      {children}
      <View style={styles.drawersEnd} />
    </View>
  );
}

/**
 * A group pinned to the bottom of the sidebar: Working, Scheduled and Archived. Scheduled and
 * Archived start collapsed and are one gray line per item.
 *
 * Collapsed, only the header and `collapsedChildren` show. Expanded, the group grows up over the
 * list until all its rows show, and scrolls once the stack is full. Toggling slides it between the two as one piece on web.
 */
export function SidebarDrawerGroup({
  label,
  icon,
  count,
  headerAction,
  expanded,
  onToggle,
  exclusive = true,
  closeRequested = false,
  onCloseRequestHandled,
  openRequested = false,
  onOpenRequestHandled,
  scrollRef,
  rowCount,
  name,
  children,
  collapsedChildren,
}: {
  label: string;
  icon: ReactNode;
  count: string;
  /** Shown in the header on hover, next to the count. */
  headerAction?: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  /** Opening it closes the other exclusive drawer. Working stays open beside them. */
  exclusive?: boolean;
  /** Slides the group closed, like pressing its header, then calls `onCloseRequestHandled`. */
  closeRequested?: boolean;
  onCloseRequestHandled?: () => void;
  /** Slides the group open, like pressing its header, then calls `onOpenRequestHandled`. */
  openRequested?: boolean;
  onOpenRequestHandled?: () => void;
  /** The rows' scroll view, for scrolling to one of them. */
  scrollRef?: RefObject<ScrollView | null>;
  rowCount: number;
  /** The section, header and scroll view derive their test ids from it. */
  name: string;
  children: ReactNode;
  /** Rows that stay under the header while it's collapsed, like the workspace you are on. */
  collapsedChildren?: ReactNode;
}) {
  const slide = useSidebarDrawerSlide({ expanded, onToggle, exclusive });
  const isCompact = useIsCompactFormFactor();
  const minRows = Math.min(rowCount, MIN_VISIBLE_ROWS);
  const toggle = slide.toggle;
  useEffect(() => {
    if (!closeRequested) return;
    onCloseRequestHandled?.();
    if (expanded) toggle();
  }, [closeRequested, expanded, onCloseRequestHandled, toggle]);
  useEffect(() => {
    if (!openRequested) return;
    onOpenRequestHandled?.();
    if (!expanded) toggle();
  }, [expanded, onOpenRequestHandled, openRequested, toggle]);

  const section = (
    <View
      ref={slide.sectionRef}
      style={[
        styles.section,
        expanded && styles.sectionExpanded(minRows, exclusive),
        !isWeb && staticStyles.fitClip,
      ]}
      testID={`sidebar-${name}-section`}
    >
      <View style={styles.header}>
        <SidebarStatusGroupHeader
          label={label}
          icon={icon}
          count={count}
          hoverAction={headerAction}
          collapsed={!expanded}
          onToggle={slide.toggle}
          hideFocusRing
          testID={`sidebar-status-group-${name}`}
        />
      </View>
      {!expanded && collapsedChildren ? (
        <View style={styles.collapsedChildren}>{collapsedChildren}</View>
      ) : null}
      <ScrollView
        ref={scrollRef}
        // Mounted while collapsed, so expanding only shows it and the slide starts at once.
        style={[styles.rows(minRows), !expanded && styles.collapsedRows]}
        contentContainerStyle={styles.rowsContent}
        showsVerticalScrollIndicator={false}
        nestedScrollEnabled
        testID={`sidebar-${name}-rows-scroll`}
      >
        {children}
      </ScrollView>
    </View>
  );
  if (isWeb) return section;
  // Native has no slide of its own: the group's frame eases between its sizes instead, clipping
  // the rows, and the drawers above move with it. A separate view, since Reanimated must not
  // animate a view whose style Unistyles also patches. It is the stack's flex item here, so it
  // takes the open section's shrinking. Without that it keeps its rows' full height and runs out
  // of the bottom of the stack, over the sidebar's footer.
  const clipStyle = [
    staticStyles.clip,
    expanded && {
      flexShrink: expandedFlexShrink(exclusive),
      minHeight: expandedMinHeight(
        isCompact ? SIDEBAR_STATUS_GROUP_HEADER_HEIGHT.xs : SIDEBAR_STATUS_GROUP_HEADER_HEIGHT.md,
        minRows,
      ),
    },
  ];
  return (
    <Animated.View layout={DRAWER_LAYOUT_TRANSITION} style={clipStyle}>
      <SidebarDrawerRows>{section}</SidebarDrawerRows>
    </Animated.View>
  );
}

/** Matches the web slide's 200ms. */
const DRAWER_LAYOUT_TRANSITION = LinearTransition.duration(200);

const staticStyles = RNStyleSheet.create({
  clip: { overflow: "hidden" },
  // The section follows its clip view down, whatever its own share of the stack's shrinking.
  fitClip: { flexShrink: 1 },
});

/**
 * Starts a block of rows, "Today" or a date. Sticks to the top of the stack while you scroll
 * through its block (web only). Only the strip above the line is opaque, so while it's stuck the
 * rows scroll right up to the line, and the label sits on top of them in a pill.
 */
export function SidebarDrawerDivider({ label, testID }: { label: string; testID: string }) {
  return (
    <View style={styles.dayDivider} testID={testID}>
      <View style={styles.dayLine} />
      <View style={styles.dayLabelRow} pointerEvents="none">
        <View style={styles.dayPill}>
          <Text style={styles.dayLabel} numberOfLines={1}>
            {label}
          </Text>
        </View>
      </View>
    </View>
  );
}

function resolveDrawerRowBackdrop(selected: boolean, isHovered: boolean): SidebarSurfaceBackdrop {
  if (selected) return "surfaceSidebarSelected";
  if (isHovered) return "surfaceSidebarHover";
  return "surfaceSidebar";
}

function resolveDrawerRowEmphasisStyles(
  emphasis: "muted" | "live",
  dimmed: boolean,
  isHovered: boolean,
) {
  const isLive = emphasis === "live";
  return {
    icon: [styles.icon, isLive && styles.iconLive, dimmed && styles.iconDimmed],
    label: [
      styles.label,
      isLive && !dimmed && styles.labelLive,
      isLive && !dimmed && isHovered && styles.labelLiveHovered,
      dimmed && styles.labelDimmed,
    ],
  };
}

/**
 * One gray line: an icon, a label and a trailing time. Hovering swaps the time for the row's
 * action buttons, which stay up while one of them is pending. A time that ticks passes
 * `renderTrailing`, so only its own component re-renders.
 */
export function SidebarDrawerRow({
  renderIcon,
  label,
  detail,
  renderDetailTrailing,
  trailingLabel = "",
  renderTrailing,
  renderActions,
  actionCount = 2,
  actionsPending,
  showActionsOnHover = true,
  emphasis = "muted",
  dimmed = false,
  selected = false,
  onPress,
  accessibilityLabel,
  testID,
}: {
  renderIcon: (isHovered: boolean) => ReactNode;
  label: string;
  /** A smaller second line under the label. */
  detail?: readonly SidebarDrawerDetailItem[];
  /** Right-aligned peer items on the detail line (e.g. PR badge and CI checks). */
  renderDetailTrailing?: (backdrop: SidebarSurfaceBackdrop) => ReactNode;
  trailingLabel?: string;
  renderTrailing?: () => ReactNode;
  renderActions: () => ReactNode;
  /** How many buttons `renderActions` draws, so the row keeps room for them. */
  actionCount?: number;
  /** Keeps the actions up instead of the time, while one runs or a menu of them is open. */
  actionsPending: boolean;
  /** Off for touch layouts, whose trailing already holds the actions they need. */
  showActionsOnHover?: boolean;
  /** Live rows (Scheduled) use Done contrast; muted rows (Archived) recede. */
  emphasis?: "muted" | "live";
  dimmed?: boolean;
  /** Its workspace is the one open, like a selected live row. */
  selected?: boolean;
  onPress: () => void;
  accessibilityLabel: string;
  testID: string;
}) {
  // Hover is tracked on the outer View, since the action buttons are Pressables inside the row.
  const [isHovered, setIsHovered] = useState(false);
  const handlePointerEnter = useCallback(() => setIsHovered(true), []);
  const handlePointerLeave = useCallback(() => setIsHovered(false), []);
  const showActions = (showActionsOnHover && isHovered) || actionsPending;
  const detailBackdrop = resolveDrawerRowBackdrop(selected, isHovered);
  const emphasisStyles = resolveDrawerRowEmphasisStyles(emphasis, dimmed, isHovered);
  const detailTrailing = renderDetailTrailing?.(detailBackdrop);
  const hasDetail = (detail !== undefined && detail.length > 0) || Boolean(detailTrailing);
  const rowStyle = useCallback(
    ({ pressed }: PressableStateCallbackType) => [
      styles.row,
      isHovered && styles.rowHovered,
      selected && styles.rowSelected,
      pressed && styles.rowPressed,
    ],
    [isHovered, selected],
  );

  return (
    <View
      style={styles.rowContainer}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
    >
      <Pressable
        style={rowStyle}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        aria-selected={selected}
        testID={testID}
      >
        <View style={emphasisStyles.icon}>{renderIcon(isHovered)}</View>
        {/* Like live workspace rows: the time and actions end the title line, and the detail line
            runs the full width under both. */}
        <View style={styles.content}>
          <View style={styles.titleLine}>
            <Text style={emphasisStyles.label} numberOfLines={1}>
              {label}
            </Text>
            <View style={styles.trailing(actionCount)}>
              <View style={showActions && styles.hidden}>
                {renderTrailing ? renderTrailing() : <SidebarDrawerRowTime label={trailingLabel} />}
              </View>
              {showActions ? <View style={styles.actions}>{renderActions()}</View> : null}
            </View>
          </View>
          {hasDetail ? (
            <SidebarDrawerDetail items={detail ?? EMPTY_DETAIL_ITEMS} trailing={detailTrailing} />
          ) : null}
        </View>
      </Pressable>
    </View>
  );
}

/** Matches the meta line under live workspace rows: muted icons and text, dot separated. */
function SidebarDrawerDetail({
  items,
  trailing,
}: {
  items: readonly SidebarDrawerDetailItem[];
  trailing?: ReactNode;
}) {
  return (
    <View style={styles.detail}>
      {items.length > 0 ? (
        <View style={styles.detailLeading}>
          {items.map(({ key, Icon, text, iconTone, keepWidth, fill }, index) => (
            <Fragment key={key}>
              {index > 0 ? <Text style={styles.detailSeparator}>·</Text> : null}
              <View
                style={[
                  styles.detailItem,
                  keepWidth && styles.detailItemKept,
                  fill && styles.detailItemFill,
                ]}
              >
                <View style={styles.detailIcon}>
                  <Icon
                    size={HOST_BADGE_ICON_SIZE}
                    uniProps={
                      iconTone === "warning" ? warningColorMapping : foregroundMutedColorMapping
                    }
                  />
                </View>
                <Text style={styles.detailText} numberOfLines={1}>
                  {text}
                </Text>
              </View>
            </Fragment>
          ))}
        </View>
      ) : null}
      {trailing}
    </View>
  );
}

/** Matches the time on live workspace rows. */
export function SidebarDrawerRowTime({ label }: { label: string }) {
  return (
    <Text style={styles.timestamp} numberOfLines={1}>
      {label}
    </Text>
  );
}

export function SidebarDrawerRowAction({
  renderIcon,
  label,
  pending,
  disabled,
  onPress,
  testID,
}: {
  renderIcon: (state: { hovered?: boolean }) => ReactNode;
  label: string;
  pending: boolean;
  disabled: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      hitSlop={2}
      style={sidebarDrawerRowActionStyle}
      disabled={disabled}
      onPress={onPress}
      accessibilityLabel={label}
      testID={testID}
    >
      {pending ? (
        <ThemedLoadingSpinner size={ICON_SIZE.sm} uniProps={foregroundMutedColorMapping} />
      ) : (
        renderIcon
      )}
    </Pressable>
  );
}

/** The look of a row action button, for menu triggers that sit among them. */
export function sidebarDrawerRowActionStyle({
  hovered = false,
}: PressableStateCallbackType & { hovered?: boolean }) {
  return [styles.actionButton, hovered && styles.actionButtonHovered];
}

const styles = StyleSheet.create((theme) => ({
  drawers: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: "70%",
    paddingHorizontal: theme.spacing[2],
  },
  drawersBesideKeyboard: {
    maxHeight: "100%",
  },
  // The Archived drawer ends the list. With its header's margin, this puts its label as far above
  // the footer line as Scheduled's label is above Archived's.
  drawersEnd: {
    height: theme.spacing[1],
    backgroundColor: theme.colors.surfaceSidebar,
  },
  section: {},
  // Shrinks once the stack reaches its limit, down to its header and first rows. Flexbox takes from
  // each group in proportion to its height, so without the floor a long Archived squeezes Working
  // to a sliver that the headers below paint over. Working shrinks by so little that Scheduled or
  // Archived gives up its room first.
  sectionExpanded: (minRows: number, exclusive: boolean) => ({
    flexShrink: expandedFlexShrink(exclusive),
    minHeight: {
      xs: expandedMinHeight(SIDEBAR_STATUS_GROUP_HEADER_HEIGHT.xs, minRows),
      md: expandedMinHeight(SIDEBAR_STATUS_GROUP_HEADER_HEIGHT.md, minRows),
    },
  }),
  // The header and rows carry the background, since they are what slides.
  header: {
    backgroundColor: theme.colors.surfaceSidebar,
    zIndex: 1,
  },
  collapsedRows: {
    display: "none",
  },
  collapsedChildren: {
    paddingBottom: theme.spacing[1],
    backgroundColor: theme.colors.surfaceSidebar,
  },
  // As tall as its rows, until the stack runs out of room. ScrollView grows by default.
  rows: (minRows: number) => ({
    flexGrow: 0,
    flexShrink: 1,
    minHeight: minRows * (ROW_LINE_HEIGHT + theme.spacing[1] * 2),
    backgroundColor: theme.colors.surfaceSidebar,
  }),
  // Matches `statusGroupBlockExpanded` in sidebar-status-list.tsx.
  rowsContent: {
    paddingBottom: theme.spacing[1],
  },
  // Only the hover target. Layout lives on the Pressable inside it.
  rowContainer: {
    position: "relative",
  },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    // Indented under the group header, like `rowIndented` on live rows under a status header.
    paddingLeft: theme.spacing[2] + theme.spacing[2],
    paddingRight: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
    outlineWidth: 0,
    outlineColor: "transparent",
    userSelect: "none",
  },
  rowHovered: {
    backgroundColor: theme.colors.surfaceSidebarHover,
  },
  rowSelected: {
    backgroundColor: theme.colors.surfaceSidebarSelected,
  },
  rowPressed: {
    backgroundColor: theme.colors.surface2,
  },
  // Centered on the title line.
  icon: {
    height: ROW_LINE_HEIGHT,
    justifyContent: "center",
    opacity: 0.6,
  },
  iconLive: {
    opacity: 1,
  },
  iconDimmed: {
    opacity: 0.35,
  },
  content: {
    flex: 1,
    minWidth: 0,
  },
  titleLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  label: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    lineHeight: ROW_LINE_HEIGHT,
  },
  // Matches `workspaceBranchText` / `workspaceBranchTextHovered` on live rows (Working, Done).
  labelLive: {
    color: theme.colors.foreground,
    opacity: 0.76,
  },
  labelLiveHovered: {
    opacity: 1,
  },
  // The spacing matches `WorkspaceMetaRow`.
  detail: {
    height: DETAIL_LINE_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[2],
    minWidth: 0,
  },
  detailLeading: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
  },
  detailItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    minWidth: HOST_BADGE_ICON_SIZE,
    flexShrink: 1,
    overflow: "hidden",
  },
  detailItemKept: {
    flexShrink: 0,
    maxWidth: "60%",
  },
  // Matches `fill` in `WorkspaceMetaRow` so a long branch gives way before a short host label.
  detailItemFill: {
    flexShrink: 100000,
    minWidth: HOST_BADGE_ICON_SIZE,
  },
  detailIcon: {
    flexShrink: 0,
  },
  detailText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: 14,
    flexShrink: 1,
    minWidth: 0,
  },
  detailSeparator: {
    color: theme.colors.foregroundExtraMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: 14,
    flexShrink: 0,
  },
  labelDimmed: {
    color: theme.colors.foregroundExtraMuted,
  },
  // Holds the time and, on hover, the action buttons over it, so the row keeps its width.
  trailing: (actionCount: number) => ({
    minWidth: ACTION_BUTTON_SIZE * actionCount + ACTION_BUTTON_GAP * (actionCount - 1),
    alignItems: "flex-end" as const,
    justifyContent: "center" as const,
  }),
  hidden: {
    opacity: 0,
  },
  actions: {
    position: "absolute",
    right: 0,
    flexDirection: "row",
    gap: ACTION_BUTTON_GAP,
  },
  actionButton: {
    width: ACTION_BUTTON_SIZE,
    height: ACTION_BUTTON_SIZE,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 4,
  },
  // Matches the kebab on live rows.
  actionButtonHovered: {
    backgroundColor: theme.colors.surface2,
  },
  timestamp: {
    lineHeight: ROW_LINE_HEIGHT,
    color: theme.colors.foregroundExtraMuted,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.normal,
    flexShrink: 0,
  },
  dayDivider: {
    height: DAY_LINE_TOP + 1,
    // Matches the strip above the line, so a block's first row sits as far below the line as the
    // previous block's last row sits above it. Margin keeps the gap out of the opaque sticky strip.
    marginBottom: DAY_LINE_TOP,
    justifyContent: "flex-end",
    paddingLeft: theme.spacing[2] + theme.spacing[2],
    paddingRight: theme.spacing[2],
    backgroundColor: theme.colors.surfaceSidebar,
    userSelect: "none",
    // Above the rows so the label overlaps them.
    zIndex: 1,
    _web: {
      position: "sticky",
      top: 0,
    },
  },
  dayLine: {
    height: 1,
    backgroundColor: theme.colors.border,
  },
  // Centered on the line, so the pill's lower half overlaps the row below.
  dayLabelRow: {
    position: "absolute",
    top: DAY_LINE_TOP + 0.5 - DAY_LABEL_LINE_HEIGHT / 2 - DAY_PILL_INSET_Y,
    left: 0,
    right: 0,
    alignItems: "center",
  },
  dayPill: {
    paddingHorizontal: theme.spacing[1.5],
    paddingVertical: DAY_PILL_INSET_Y - 1,
    borderWidth: 1,
    borderColor: "transparent",
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.surfaceSidebar,
  },
  dayLabel: {
    color: theme.colors.foregroundExtraMuted,
    fontSize: 11,
    lineHeight: DAY_LABEL_LINE_HEIGHT,
  },
}));
