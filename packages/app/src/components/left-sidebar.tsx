import { SidebarViewSlot } from "@/plugins/sidebar-view";
import { useAddHost } from "@/hosts/add-host";
import { FolderPlus, GitBranch, Server, Settings, type LucideIcon } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet as RNStyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import {
  Gesture,
  type GestureType,
  ScrollView as GHScrollView,
} from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import {
  TitlebarDragRegion,
  WINDOW_CONTENT_DATASET,
} from "@/components/desktop/titlebar-drag-region";
import { SidebarCloseButton } from "@/components/headers/sidebar-close-button";
import {
  resolveDesktopSidebarInsetLeft,
  resolveDesktopSidebarInsetTop,
  resolveDesktopSidebarWidth,
} from "@/components/desktop-sidebar-layout";
import {
  useWindowLayout,
  useWindowSafeAreaInsets,
  resolveDesktopDivisionLayout,
} from "@/window-layout";
import {
  SIDEBAR_RESIZE_ACTIVATION_OFFSET,
  SIDEBAR_RESIZE_FAIL_OFFSET,
} from "@/components/sidebar-resize-handle-layout";
import { HostPicker } from "@/components/hosts/host-picker";
import { SidebarSeparator } from "@/components/sidebar/sidebar-separator";
import { SidebarToastRegion } from "@/components/sidebar/sidebar-toast-region";
import { SidebarSelectionHost } from "@/sidebar-selection";
import { SidebarNavRows, useVisibleSidebarNavItems } from "@/components/sidebar/sidebar-nav-rows";
import { SidebarFooterIconHighlight } from "@/components/sidebar/sidebar-footer-icon-highlight";
import { SidebarHelpMenu } from "@/components/sidebar/sidebar-help-menu";
import { SidebarFooterOverflowMenu } from "@/components/sidebar/sidebar-footer-overflow-menu";
import {
  resolveSidebarFooterLayout,
  SIDEBAR_FOOTER_ACTIONS,
  type SidebarFooterAction,
} from "@/components/sidebar-footer-layout";
import {
  controlSizingForLayout,
  mapLayout,
  TOOLBAR_CONTROL_SIZES,
} from "@/components/ui/control-geometry";
import {
  SidebarNewWorkspaceMenu,
  SidebarRailMenusSource,
} from "@/components/sidebar/sidebar-new-workspace-menu";
import { SidebarSearchButton } from "@/components/sidebar/sidebar-search-button";
import { SidebarResizeHandle } from "@/components/sidebar-resize-handle";
import { DensityIcon } from "@/components/ui/density-icon";
import { Shortcut } from "@/components/ui/shortcut";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { HEADER_INNER_HEIGHT, useIsCompactFormFactor } from "@/constants/layout";
import { isNative as platformIsNative } from "@/constants/platform";
import { useOpenAddProject } from "@/hooks/use-open-add-project";
import { useShortcutKeys } from "@/hooks/use-shortcut-keys";
import {
  type SidebarProjectEntry,
  type SidebarWorkspaceEntry,
} from "@/hooks/use-sidebar-workspaces-list";
import { density } from "@/styles/density";
import { SPACING } from "@/styles/theme";
import { useSidebarModel } from "@/components/sidebar/sidebar-model";
import type { PinnedSidebarGroups } from "@/hooks/use-sidebar-pins";
import { RetainedPanelActivity } from "@/components/retained-panel";
import type { SidebarWorkspaceGroup } from "@/components/sidebar/sidebar-labels";
import type { SidebarProjectIconTarget } from "@/utils/sidebar-project-row-model";
import { useHosts } from "@/runtime/host-runtime";
import { PluginSidebarItem } from "@/plugins/sidebar-items";
import { useSidebarNavItems } from "@/sidebar-nav/use-sidebar-nav-items";
import { usePanelStore } from "@/stores/panel-store";
import { useHasOwnedWindowChromeObstruction, WindowChromeSafeArea } from "@/utils/desktop-window";
import { headerIconSlotStyle } from "@/components/headers/header-toggle-button";
import { StagePill } from "@/stage/stage-pill";
import { OutOfDatePill } from "@/stage/out-of-date-pill";
import { useCloseAgentListGesture } from "@/mobile-panels/gestures";
import { useLeftPanelWidth } from "@/mobile-panels/provider";
import { MobilePanelOverlay } from "@/mobile-panels/presentation";
import { buildSettingsHostSectionRoute } from "@/utils/host-routes";
import { useActiveWorkspaceSelection } from "@/stores/navigation-active-workspace-store";
import { openSettingsFromSidebar } from "@/navigation/settings-navigation";
import { SidebarAgentListSkeleton } from "./sidebar-agent-list-skeleton";
import { SidebarCalloutSlot } from "./sidebar-callout-slot";
import { SidebarWorkspaceList } from "./sidebar-workspace-list";
import { useHasVerticalBarRail } from "@/vertical-bar/rail";
import { useHasWideVerticalBarRail, useLeadingBarStripWidth } from "@/vertical-bar/has-rail";
import { useIsSidebarUnderBar } from "@/vertical-bar/sidebar-under-bar";
import { useKeyboardShift } from "@/keyboard/shift";
import { resolveVerticalBarBottomInset } from "@/utils/vertical-status-bar";

type SidebarTheme = ReturnType<typeof useUnistyles>["theme"];

/** The footer icon line's inset; the overflow layout counts it as space the buttons can't use. */
const FOOTER_ROW_PADDING = SPACING[2];
// The chrome row's padding beside the window controls, or at the window's edge without them.
const DESKTOP_CHROME_ROW_PADDING = 8;

const DEV_BUILD_LABEL = process.env.EXPO_PUBLIC_PASEO_DEV_BUILD_LABEL?.trim() || null;

interface SidebarSharedProps {
  theme: SidebarTheme;
  workspaceGroups: SidebarWorkspaceGroup[];
  snoozedWorkspaces: SidebarWorkspaceEntry[];
  projectIconTargets: SidebarProjectIconTarget[];
  allProjectIconTargets: SidebarProjectIconTarget[];
  pinnedGroups: PinnedSidebarGroups;
  projects: SidebarProjectEntry[];
  allProjects: SidebarProjectEntry[];
  hasProjectsBeforeFilter: boolean;
  workspaceEntriesByKey: ReadonlyMap<string, SidebarWorkspaceEntry>;
  isInitialLoad: boolean;
  shortcutIndexByWorkspaceKey: Map<string, number>;
  handleOpenProject: () => void;
  handleSettings: () => void;
  labels: SidebarLabels;
  handleAddHost: () => void;
  handleOpenHostSettings: (serverId: string) => void;
}

interface SidebarLabels {
  addProject: string;
  hosts: string;
  settings: string;
  searchHosts: string;
  closeSidebar: string;
}

interface MobileSidebarProps extends SidebarSharedProps {
  active: boolean;
  insetsTop: number;
  insetsBottom: number;
  /**
   * The vertical bar's strip on a screen that has one (the iPhone Duo's front screen). The sidebar
   * stops at it, and its buttons move into the bar.
   */
  railInset: number;
  closeSidebar: () => void;
}

interface DesktopSidebarProps extends SidebarSharedProps {
  insetsTop: number;
  active: boolean;
  overlay: boolean;
}

export const LeftSidebar = memo(function LeftSidebar({
  active,
  desktopOverlay,
}: {
  active: boolean;
  desktopOverlay: boolean;
}) {
  const { theme } = useUnistyles();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const windowInsets = useWindowSafeAreaInsets();
  const hasVerticalBarRail = useHasVerticalBarRail();
  const isCompactLayout = useIsCompactFormFactor();
  const activeWorkspace = useActiveWorkspaceSelection();
  const showMobileAgent = usePanelStore((state) => state.showMobileAgent);

  const {
    projects,
    allProjects,
    hasProjectsBeforeFilter,
    workspaceEntriesByKey,
    isInitialLoad,
    workspaceGroups,
    snoozedWorkspaces,
    projectIconTargets,
    allProjectIconTargets,
    pinnedGroups,
    shortcutModel,
  } = useSidebarModel();
  const { shortcutIndexByWorkspaceKey } = shortcutModel;

  const openProjectPicker = useOpenAddProject();

  // Workspace destinations close the overlay; Settings retains it for the return journey.
  const handleOpenProject = useCallback(() => {
    void openProjectPicker();
  }, [openProjectPicker]);

  const handleSettings = useCallback(() => {
    openSettingsFromSidebar({ workspace: activeWorkspace, isCompact: isCompactLayout });
  }, [activeWorkspace, isCompactLayout]);

  const handleAddHost = useAddHost();

  const handleOpenHostSettings = useCallback(
    (serverId: string) => {
      openSettingsFromSidebar({
        workspace: activeWorkspace,
        isCompact: isCompactLayout,
        route: buildSettingsHostSectionRoute(serverId, "daemon"),
      });
    },
    [activeWorkspace, isCompactLayout],
  );

  const labels = useMemo(
    (): SidebarLabels => ({
      addProject: t("sidebar.actions.addProject"),
      hosts: t("sidebar.actions.hosts"),
      settings: t("sidebar.actions.settings"),
      searchHosts: t("sidebar.host.searchPlaceholder"),
      closeSidebar: t("sidebar.actions.closeSidebar"),
    }),
    [t],
  );

  const sharedProps = {
    theme,
    workspaceGroups,
    snoozedWorkspaces,
    projectIconTargets,
    allProjectIconTargets,
    pinnedGroups,
    projects,
    allProjects,
    hasProjectsBeforeFilter,
    workspaceEntriesByKey,
    isInitialLoad,
    shortcutIndexByWorkspaceKey,
    labels,
  };

  const handlers = {
    handleOpenProject,
    handleSettings,
    handleAddHost,
    handleOpenHostSettings,
  };

  return (
    <RetainedPanelActivity active={active}>
      {isCompactLayout ? (
        <MobileSidebar
          {...sharedProps}
          {...handlers}
          active={active}
          insetsTop={insets.top}
          insetsBottom={resolveVerticalBarBottomInset(insets)}
          railInset={hasVerticalBarRail ? insets.right : 0}
          closeSidebar={showMobileAgent}
        />
      ) : (
        <DesktopSidebar
          {...sharedProps}
          {...handlers}
          insetsTop={resolveDesktopSidebarInsetTop({
            overlay: desktopOverlay,
            safeAreaTop: insets.top,
            windowSafeAreaTop: windowInsets.top,
          })}
          active={active}
          overlay={desktopOverlay}
        />
      )}
    </RetainedPanelActivity>
  );
});

function sidebarHostOptionTestID(serverId: string): string {
  return `sidebar-host-row-${serverId}`;
}

function FooterIconButton({
  buttonRef,
  onPress,
  testID,
  label,
  icon,
  iconSizeAdjustment = 0,
  shortcutKeys,
}: {
  onPress: () => void;
  testID: string;
  label: string;
  icon: LucideIcon;
  /** Only for a glyph that reads larger than the others at the same size. */
  iconSizeAdjustment?: number;
  shortcutKeys?: ReturnType<typeof useShortcutKeys>;
  buttonRef?: RefObject<View | null>;
}) {
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <Pressable
          ref={buttonRef}
          style={styles.footerIconButton}
          testID={testID}
          nativeID={testID}
          collapsable={false}
          accessible
          accessibilityLabel={label}
          accessibilityRole="button"
          onPress={onPress}
        >
          {({ hovered, pressed }) => (
            <>
              <SidebarFooterIconHighlight visible={pressed} />
              <DensityIcon
                icon={icon}
                size="md"
                sizeAdjustment={iconSizeAdjustment}
                color={hovered ? "foreground" : "foregroundMuted"}
              />
            </>
          )}
        </Pressable>
      </TooltipTrigger>
      <TooltipContent side="top" align="center" offset={8} testID={`${testID}-tooltip`}>
        <IconTooltipContent label={label} shortcutKeys={shortcutKeys} />
      </TooltipContent>
    </Tooltip>
  );
}

function SidebarHostPicker({
  label,
  onAddHost,
  onOpenHostSettings,
}: {
  label: string;
  onAddHost: () => void;
  onOpenHostSettings: (serverId: string) => void;
}) {
  const hosts = useHosts();
  const triggerRef = useRef<View | null>(null);
  const [isOpen, setIsOpen] = useState(false);

  const handleSelect = useCallback(
    (id: string) => {
      onOpenHostSettings(id);
    },
    [onOpenHostSettings],
  );

  const handleOpen = useCallback(() => setIsOpen(true), []);

  return (
    <HostPicker
      hosts={hosts}
      value=""
      onSelect={handleSelect}
      open={isOpen}
      onOpenChange={setIsOpen}
      anchorRef={triggerRef}
      includeAddHost
      onAddHost={onAddHost}
      showActiveConnection
      searchable
      title={label}
      desktopPlacement="top-start"
      desktopMinWidth={328}
      addHostTestID="sidebar-host-add"
      hostOptionTestID={sidebarHostOptionTestID}
    >
      <FooterIconButton
        buttonRef={triggerRef}
        onPress={handleOpen}
        testID="sidebar-hosts-trigger"
        label={label}
        icon={Server}
        // Server's two boxes fill more of the square than the other glyphs.
        iconSizeAdjustment={-1}
      />
    </HostPicker>
  );
}

function IconTooltipContent({
  label,
  shortcutKeys,
}: {
  label: string;
  shortcutKeys?: ReturnType<typeof useShortcutKeys>;
}) {
  return (
    <View style={styles.tooltipRow}>
      <Text style={styles.tooltipText}>{label}</Text>
      {shortcutKeys ? <Shortcut chord={shortcutKeys} /> : null}
    </View>
  );
}

function SidebarFooter({
  handleOpenProject,
  handleSettings,
  labels,
  handleAddHost,
  handleOpenHostSettings,
  onBeforeNavigate,
  buttonsInRail = false,
}: {
  /** The footer's buttons are in the vertical bar instead (the iPhone Duo's front screen). */
  buttonsInRail?: boolean;
  handleOpenProject: () => void;
  handleSettings: () => void;
  labels: {
    addProject: string;
    hosts: string;
    settings: string;
    searchHosts: string;
  };
  handleAddHost: () => void;
  handleOpenHostSettings: (serverId: string) => void;
  onBeforeNavigate?: () => void;
}) {
  const newAgentKeys = useShortcutKeys("new-agent");
  const settingsKeys = useShortcutKeys("toggle-settings");
  const isCompactLayout = useIsCompactFormFactor();
  const [rowWidth, setRowWidth] = useState(0);
  const handleRowLayout = useCallback((event: LayoutChangeEvent) => {
    setRowWidth(event.nativeEvent.layout.width);
  }, []);
  const { inline, overflow } = useMemo(
    () =>
      resolveSidebarFooterLayout({
        rowWidth,
        controlSize: TOOLBAR_CONTROL_SIZES[controlSizingForLayout(isCompactLayout)],
        rowPadding: FOOTER_ROW_PADDING,
        actions: SIDEBAR_FOOTER_ACTIONS,
      }),
    [rowWidth, isCompactLayout],
  );
  const isInline = (action: SidebarFooterAction) => inline.includes(action);

  // With its buttons in the vertical bar, the footer is only the plugin rows, if any.
  if (buttonsInRail) {
    return <SidebarFooterRows onBeforeNavigate={onBeforeNavigate} standalone />;
  }

  // One line of icons: Add project, Hosts, then Help and Settings at the end. Actions that
  // don't fit move behind a caret before Settings.
  return (
    <View style={styles.footerContainer} testID="sidebar-footer">
      <SidebarFooterRows onBeforeNavigate={onBeforeNavigate} />
      <View
        style={styles.sidebarFooter}
        onLayout={handleRowLayout}
        testID="sidebar-footer-bottom-line"
      >
        {isInline("add-project") ? (
          <FooterIconButton
            onPress={handleOpenProject}
            testID="sidebar-add-project"
            label={labels.addProject}
            icon={FolderPlus}
            shortcutKeys={newAgentKeys}
          />
        ) : null}
        {isInline("hosts") ? (
          <SidebarHostPicker
            label={labels.hosts}
            onAddHost={handleAddHost}
            onOpenHostSettings={handleOpenHostSettings}
          />
        ) : null}
        <View style={styles.footerSpacer} />
        {isInline("help") ? <SidebarHelpMenu /> : null}
        {overflow.length > 0 ? (
          <SidebarFooterOverflowMenu
            actions={overflow}
            labels={labels}
            onAddProject={handleOpenProject}
            onSettings={handleSettings}
            onAddHost={handleAddHost}
            onOpenHostSettings={handleOpenHostSettings}
          />
        ) : null}
        {isInline("settings") ? (
          <FooterIconButton
            onPress={handleSettings}
            testID="sidebar-settings"
            label={labels.settings}
            icon={Settings}
            shortcutKeys={settingsKeys}
          />
        ) : null}
      </View>
    </View>
  );
}

/** The plugin footer rows in the user's `sidebarFooterItems` order. */
function SidebarFooterRows({
  onBeforeNavigate,
  standalone = false,
}: {
  onBeforeNavigate?: () => void;
  /** Without the footer's icon line: the rows carry the footer's top rule and no rule below. */
  standalone?: boolean;
}) {
  const { items } = useSidebarNavItems("footer");
  const rowsRef = useRef<View | null>(null);
  const visibleItems = items.filter((item) => item.visible);
  if (visibleItems.length === 0) return null;
  const rows = (
    <View ref={rowsRef} collapsable={false} style={styles.footerRows}>
      {visibleItems.map((item) => (
        <PluginSidebarItem
          key={item.key}
          group={item.group}
          section="footer"
          fallbackAnchorRef={rowsRef}
          onBeforeNavigate={onBeforeNavigate}
        />
      ))}
    </View>
  );
  if (standalone) {
    return (
      <View style={styles.footerContainer} testID="sidebar-footer">
        {rows}
      </View>
    );
  }
  return (
    <>
      {rows}
      <SidebarSeparator testID="sidebar-footer-separator" />
    </>
  );
}

function MobileSidebar({
  active,
  theme,
  workspaceGroups,
  snoozedWorkspaces,
  projectIconTargets,
  allProjectIconTargets,
  pinnedGroups,
  projects,
  allProjects,
  hasProjectsBeforeFilter,
  workspaceEntriesByKey,
  isInitialLoad,
  shortcutIndexByWorkspaceKey,
  handleOpenProject,
  handleSettings,
  labels,
  handleAddHost,
  handleOpenHostSettings,
  insetsTop,
  insetsBottom,
  railInset,
  closeSidebar,
}: MobileSidebarProps) {
  const insets = useSafeAreaInsets();
  const { gesture: closeGesture, gestureRef: closeGestureRef } = useCloseAgentListGesture();

  const handleWorkspacePress = useCallback(() => {
    closeSidebar();
  }, [closeSidebar]);

  const firstRowLeading = useMemo(
    () => (
      <View style={styles.mobileStagePills}>
        <StagePill />
        <OutOfDatePill />
      </View>
    ),
    [],
  );

  const firstRowTrailing = useMemo(
    () => (
      <View style={styles.mobileTopActions(insets.right)}>
        <SidebarSearchButton compact />
        <SidebarNewWorkspaceMenu onBeforeNavigate={closeSidebar} compact />
        <SidebarCloseButton
          largeGlyph
          label={labels.closeSidebar}
          onPress={closeSidebar}
          testID="sidebar-close"
          nativeID="sidebar-close"
        />
      </View>
    ),
    [labels.closeSidebar, closeSidebar, insets.right],
  );
  const { width: windowWidth } = useWindowDimensions();
  const railFrameStyle = useMemo(() => ({ right: railInset }), [railInset]);

  const mobileSidebarInsetStyle = useMemo(
    () => ({
      paddingTop: insetsTop,
      paddingBottom: insetsBottom,
      backgroundColor: theme.colors.surfaceSidebar,
      ...(railInset > 0 ? { width: windowWidth - railInset } : null),
    }),
    [insetsTop, insetsBottom, theme.colors.surfaceSidebar, railInset, windowWidth],
  );

  const navRows = (
    <SidebarNavRows
      style={styles.mobileNavRowsGroup}
      onBeforeNavigate={closeSidebar}
      firstRowLeading={firstRowLeading}
      // Beside a vertical bar the bar holds search, + and the toggle.
      firstRowTrailing={railInset > 0 ? null : firstRowTrailing}
    />
  );

  return (
    <MobilePanelOverlay
      panel="agent-list"
      closeGesture={closeGesture}
      panelStyle={mobileSidebarInsetStyle}
      frameStyle={railInset > 0 ? railFrameStyle : undefined}
    >
      <View
        style={[styles.sidebarContent, railInset > 0 && styles.sidebarContentBesideVerticalBar]}
        pointerEvents="auto"
        testID="left-sidebar"
      >
        <WindowChromeSafeArea placement="below" />
        <SidebarNavScroll closeGestureRef={closeGestureRef}>{navRows}</SidebarNavScroll>

        <SidebarViewSlot dismiss={handleWorkspacePress}>
          <SidebarToastRegion active={active}>
            {isInitialLoad ? (
              <SidebarAgentListSkeleton />
            ) : (
              <SidebarWorkspaceList
                shortcutIndexByWorkspaceKey={shortcutIndexByWorkspaceKey}
                workspaceGroups={workspaceGroups}
                snoozedWorkspaces={snoozedWorkspaces}
                projectIconTargets={projectIconTargets}
                allProjectIconTargets={allProjectIconTargets}
                pinnedGroups={pinnedGroups}
                projects={projects}
                allProjects={allProjects}
                hasProjectsBeforeFilter={hasProjectsBeforeFilter}
                workspaceEntriesByKey={workspaceEntriesByKey}
                onWorkspacePress={handleWorkspacePress}
                parentGestureRef={closeGestureRef}
                dragGestureHostActive={active}
              />
            )}
            <SidebarSelectionHost active={active} workspaceEntriesByKey={workspaceEntriesByKey} />
          </SidebarToastRegion>
        </SidebarViewSlot>

        <SidebarFooter
          handleOpenProject={handleOpenProject}
          handleSettings={handleSettings}
          labels={labels}
          handleAddHost={handleAddHost}
          handleOpenHostSettings={handleOpenHostSettings}
          onBeforeNavigate={closeSidebar}
          buttonsInRail={railInset > 0}
        />
        {railInset > 0 ? <SidebarRailMenusSource onBeforeNavigate={closeSidebar} /> : null}
      </View>
    </MobilePanelOverlay>
  );
}

interface SidebarNavScrollProps {
  closeGestureRef: RefObject<GestureType | undefined>;
  /** Web only: the viewport emits no window regions (see WINDOW_CONTENT_DATASET). */
  windowContent?: boolean;
  children: ReactNode;
}

// The capped, scrolling nav block shared by the mobile and desktop sidebars, with the
// divider below it. The divider is a sibling because Unistyles does not patch the
// gesture-handler ScrollView.
function SidebarNavScroll({ closeGestureRef, windowContent, children }: SidebarNavScrollProps) {
  return (
    <>
      {platformIsNative ? (
        <GHScrollView
          // Same contract as the workspace list: vertical drags scroll the nav
          // block, a clear horizontal intent still activates the close pan.
          simultaneousHandlers={closeGestureRef}
          style={styles.navScroll}
          showsVerticalScrollIndicator={false}
          alwaysBounceVertical={false}
          testID="sidebar-nav-scroll"
        >
          {children}
        </GHScrollView>
      ) : (
        <ScrollView
          dataSet={windowContent ? WINDOW_CONTENT_DATASET : undefined}
          style={styles.navScroll}
          showsVerticalScrollIndicator={false}
          alwaysBounceVertical={false}
          testID="sidebar-nav-scroll"
        >
          {children}
        </ScrollView>
      )}
      <SidebarSeparator testID="sidebar-nav-separator" />
    </>
  );
}

/**
 * Holds the keyboard's room at the pinned sidebar's end, so the drawers at its bottom (Working,
 * Scheduled and Archived) stay above a keyboard that a field beside the sidebar raised. It takes
 * the room as the keyboard starts up and gives it back once the keyboard is gone, two layouts per
 * keyboard, not one per frame. The phone sidebar needs none: opening it closes the keyboard.
 */
function SidebarKeyboardSpacer() {
  const { layoutShift } = useKeyboardShift();
  const style = useAnimatedStyle(() => ({ height: layoutShift.value }));
  return <Animated.View style={style} />;
}

function DesktopSidebar({
  theme,
  workspaceGroups,
  snoozedWorkspaces,
  projectIconTargets,
  allProjectIconTargets,
  pinnedGroups,
  projects,
  allProjects,
  hasProjectsBeforeFilter,
  workspaceEntriesByKey,
  isInitialLoad,
  shortcutIndexByWorkspaceKey,
  handleOpenProject,
  handleSettings,
  labels,
  handleAddHost,
  handleOpenHostSettings,
  insetsTop,
  active,
  overlay,
}: DesktopSidebarProps) {
  const setSidebarWidth = usePanelStore((state) => state.setSidebarWidth);
  const hasWideRail = useHasWideVerticalBarRail(false);
  // Under the bar the sidebar draws over the screens, which paint its color behind it. It lets
  // touches through where it's empty, so the bar's buttons above it stay tappable.
  const underBar = useIsSidebarUnderBar();
  // Beside a vertical bar down the left side, the sidebar starts where the bar's strip ends.
  const barStripWidth = useLeadingBarStripWidth();
  const underBarFrameStyle = useMemo(
    () => [staticStyles.desktopSidebarUnderBar, { left: barStripWidth }],
    [barStripWidth],
  );
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const viewportWidth = windowWidth - insets.left - insets.right;
  const divisionLayout = resolveDesktopDivisionLayout({
    geometry: useWindowLayout(),
    windowWidth,
    windowHeight,
    leftInset: insets.left,
    rightInset: insets.right,
  });
  const visibleSidebarWidth = useLeftPanelWidth();

  const closeSidebar = usePanelStore((state) => state.showMobileAgent);
  const { gesture: closeGesture, gestureRef: closeGestureRef } = useCloseAgentListGesture(overlay);

  const startWidth = useSharedValue(visibleSidebarWidth);
  const resizeWidth = useSharedValue(visibleSidebarWidth);
  const [resizePressed, setResizePressed] = useState(false);
  const showResizeGrip = useCallback(() => setResizePressed(true), []);
  const hideResizeGrip = useCallback(() => setResizePressed(false), []);

  useEffect(() => {
    resizeWidth.value = visibleSidebarWidth;
  }, [resizeWidth, visibleSidebarWidth]);

  const resizeGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(divisionLayout === null)
        .hitSlop({ left: 8, right: 8, top: 0, bottom: 0 })
        .onBegin(() => {
          scheduleOnRN(showResizeGrip);
        })
        // Horizontal intent only, so a finger dragging down the touch grip scrolls
        // the workspace list instead of resizing. Anchoring the start width to the
        // activation translation keeps the extra threshold from jumping the edge.
        .activeOffsetX([-SIDEBAR_RESIZE_ACTIVATION_OFFSET, SIDEBAR_RESIZE_ACTIVATION_OFFSET])
        .failOffsetY([-SIDEBAR_RESIZE_FAIL_OFFSET, SIDEBAR_RESIZE_FAIL_OFFSET])
        .onStart((event) => {
          startWidth.value = visibleSidebarWidth - event.translationX;
          resizeWidth.value = visibleSidebarWidth;
        })
        .onUpdate((event) => {
          // Dragging right (positive translationX) increases width
          const newWidth = startWidth.value + event.translationX;
          resizeWidth.value = resolveDesktopSidebarWidth({
            requestedWidth: newWidth,
            viewportWidth,
          });
        })
        .onEnd((_event, success) => {
          if (success) runOnJS(setSidebarWidth)(resizeWidth.value);
        })
        .onFinalize(() => {
          scheduleOnRN(hideResizeGrip);
        }),
    [
      divisionLayout,
      hideResizeGrip,
      resizeWidth,
      setSidebarWidth,
      showResizeGrip,
      startWidth,
      viewportWidth,
      visibleSidebarWidth,
    ],
  );

  const resizeAnimatedStyle = useAnimatedStyle(() => ({
    width: divisionLayout?.sidebarWidth ?? resizeWidth.value,
  }));
  // The panel host gets no width of its own: the dock sizes to this view and the overlay fills the
  // window. A Reanimated width on the host reached Android after React had switched presentation,
  // and a lost update left the workspace at the dock width after the dock collapsed.
  const desktopSidebarStyle = useMemo(
    () => [staticStyles.desktopSidebar, resizeAnimatedStyle],
    [resizeAnimatedStyle],
  );
  const desktopSidebarBorderStyle = useMemo(
    () => [
      styles.desktopSidebarBorder(divisionLayout !== null),
      underBar && staticStyles.transparent,
      {
        flex: 1,
        paddingTop: insetsTop,
        paddingBottom: insets.bottom,
        paddingLeft: resolveDesktopSidebarInsetLeft({ overlay, safeAreaLeft: insets.left }),
      },
    ],
    [insetsTop, insets.bottom, insets.left, overlay, divisionLayout, underBar],
  );
  // With every top item hidden the sidebar starts at the Workspaces section, as before the
  // nav scroller existed: no strip above it and no divider below it.
  const hasNavRows = useVisibleSidebarNavItems().length > 0;
  const hasTrafficLights = useHasOwnedWindowChromeObstruction("top-left");
  return (
    <MobilePanelOverlay
      panel="agent-list"
      presentation={overlay ? "overlay" : "dock"}
      dockVisible={active}
      closeGesture={closeGesture}
      // Under the bar the dock itself leaves the row and draws over the screens. Its frame takes
      // the position, since a child's zIndex would stay inside the dock.
      frameStyle={underBar ? underBarFrameStyle : undefined}
      touchesPassEmptyAreas={underBar}
    >
      <Animated.View
        pointerEvents={resolveDesktopSidebarPointerEvents(active, underBar)}
        style={desktopSidebarStyle}
      >
        <View
          pointerEvents={underBar ? "box-none" : "auto"}
          style={desktopSidebarBorderStyle}
          testID="left-sidebar"
        >
          <View pointerEvents={underBar ? "box-none" : "auto"} style={styles.sidebarDragArea}>
            {/* The top row shares the window controls' line where the sidebar owns that corner,
              and holds Search and the new workspace menu at its right edge. */}
            <WindowChromeSafeArea
              placement="inline"
              horizontalPadding={DESKTOP_CHROME_ROW_PADDING}
              pointerEvents={underBar ? "box-none" : undefined}
              style={styles.desktopChromeRow}
            >
              <TitlebarDragRegion />
              {/* The window draws the sidebar toggle over this row beside the traffic lights. */}
              {hasTrafficLights ? <View style={headerIconSlotStyle.slot} /> : null}
              <View style={styles.desktopStagePills}>
                <StagePill />
                <OutOfDatePill />
              </View>
              {DEV_BUILD_LABEL ? (
                <View
                  pointerEvents="none"
                  style={styles.devBuildBadge}
                  testID="dev-build-label"
                  accessibilityLabel={`Development build: ${DEV_BUILD_LABEL}`}
                >
                  <GitBranch size={12} color={theme.colors.accentForeground} />
                  <Text numberOfLines={1} ellipsizeMode="tail" style={styles.devBuildBadgeText}>
                    {DEV_BUILD_LABEL}
                  </Text>
                </View>
              ) : null}
              {/* With a system bar (a foldable's inner screen), search and + are in the bar. */}
              {hasWideRail ? null : <SidebarSearchButton />}
              {hasWideRail ? null : <SidebarNewWorkspaceMenu onBeforeNavigate={closeSidebar} />}
            </WindowChromeSafeArea>
            {hasWideRail ? <SidebarRailMenusSource onBeforeNavigate={closeSidebar} /> : null}
          </View>
          {/* The drag overlay stays above this viewport: Electron does not clip
              app-region rects to scroll viewports, so a scrolled-out row would
              still claim its no-drag rect. */}
          {hasNavRows ? (
            <SidebarNavScroll closeGestureRef={closeGestureRef} windowContent>
              <SidebarNavRows style={styles.sidebarHeaderGroup} onBeforeNavigate={closeSidebar} />
            </SidebarNavScroll>
          ) : null}

          <SidebarViewSlot dismiss={closeSidebar}>
            <SidebarToastRegion active={active}>
              {isInitialLoad ? (
                <SidebarAgentListSkeleton />
              ) : (
                <SidebarWorkspaceList
                  shortcutIndexByWorkspaceKey={shortcutIndexByWorkspaceKey}
                  workspaceGroups={workspaceGroups}
                  snoozedWorkspaces={snoozedWorkspaces}
                  projectIconTargets={projectIconTargets}
                  allProjectIconTargets={allProjectIconTargets}
                  pinnedGroups={pinnedGroups}
                  projects={projects}
                  allProjects={allProjects}
                  hasProjectsBeforeFilter={hasProjectsBeforeFilter}
                  workspaceEntriesByKey={workspaceEntriesByKey}
                  onWorkspacePress={closeSidebar}
                  parentGestureRef={closeGestureRef}
                  dragGestureHostActive={active}
                />
              )}
              <SidebarSelectionHost active={active} workspaceEntriesByKey={workspaceEntriesByKey} />
            </SidebarToastRegion>
          </SidebarViewSlot>

          <SidebarCalloutSlot />

          <SidebarFooter
            handleOpenProject={handleOpenProject}
            handleSettings={handleSettings}
            labels={labels}
            handleAddHost={handleAddHost}
            handleOpenHostSettings={handleOpenHostSettings}
            onBeforeNavigate={closeSidebar}
            buttonsInRail={hasWideRail}
          />
          <SidebarKeyboardSpacer />

          {!overlay && divisionLayout === null ? (
            <SidebarResizeHandle
              edge="right"
              gesture={resizeGesture}
              pressed={resizePressed}
              testID="left-sidebar-resize-handle"
            />
          ) : null}
        </View>
      </Animated.View>
    </MobilePanelOverlay>
  );
}

function resolveDesktopSidebarPointerEvents(
  active: boolean,
  underBar: boolean,
): "auto" | "box-none" | "none" {
  if (!active) return "none";
  return underBar ? "box-none" : "auto";
}

// Static styles for Animated.Views — must NOT use Unistyles dynamic theme to
// avoid the "Unable to find node on an unmounted component" crash when Unistyles
// tries to patch the native node that Reanimated also manages.
const staticStyles = RNStyleSheet.create({
  desktopSidebar: {
    position: "relative" as const,
    flex: 1,
  },
  desktopSidebarUnderBar: {
    position: "absolute" as const,
    top: 0,
    bottom: 0,
    left: 0,
    zIndex: 1,
  },
  desktopSidebarHidden: {
    display: "none",
  },
  transparent: {
    backgroundColor: "transparent",
  },
});

const styles = StyleSheet.create((theme) => ({
  // The rows start flush: the chrome row, drag strip, or top band above them gives the inset.
  sidebarHeaderGroup: {
    gap: 2,
    paddingBottom: theme.spacing[1.5],
  },
  desktopDragStrip: {
    position: "relative",
    height: theme.spacing[2],
  },
  // The nav block caps at half the sidebar; a long item list scrolls inside the
  // cap instead of crowding the workspace list off a short screen.
  navScroll: {
    flexGrow: 0,
    flexShrink: 1,
    maxHeight: "50%",
  },
  mobileNavRowsGroup: {
    paddingTop: theme.spacing[2],
    gap: 2,
    paddingBottom: theme.spacing[1.5],
  },
  sidebarContent: {
    flex: 1,
    minHeight: 0,
  },
  // Beside a vertical status bar the rows' dots and counts sit close to the right edge, so the
  // left side comes in to match them. There's no status bar above the list, so it gets its own
  // room at the top.
  sidebarContentBesideVerticalBar: {
    marginLeft: -4,
    paddingTop: theme.spacing[2],
  },
  mobileTopActions: (rightInset: number) => ({
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    marginRight: theme.spacing[2] + rightInset,
  }),
  desktopSidebarBorder: (hasDivision: boolean) => ({
    borderRightWidth: hasDivision ? 0 : 1,
    borderRightColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceSidebar,
  }),
  sidebarDragArea: {
    position: "relative",
  },
  desktopChromeRow: {
    position: "relative",
    height: HEADER_INNER_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: theme.spacing[2],
    borderBottomWidth: theme.borderWidth[1],
    borderBottomColor: "transparent",
  },
  // Pushes Search and the new workspace menu to the right, so the pills sit after the traffic lights.
  desktopStagePills: {
    minWidth: 0,
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
    marginRight: "auto",
  },
  mobileStagePills: {
    minWidth: 0,
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
    marginLeft: theme.spacing[3],
    marginRight: theme.spacing[2],
  },
  devBuildBadge: {
    maxWidth: "60%",
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.accent,
  },
  devBuildBadgeText: {
    minWidth: 0,
    flexShrink: 1,
    color: theme.colors.accentForeground,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
  },
  footerContainer: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  // Buttons sit edge to edge; their own inset spaces the glyphs.
  // As tall as its buttons from the first frame, which places none until the row has measured.
  sidebarFooter: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: mapLayout(density.iconButton, (height) => height + theme.spacing[1.5] * 2),
    paddingHorizontal: FOOTER_ROW_PADDING,
    paddingVertical: theme.spacing[1.5],
  },
  // Pushes Help and Settings to the end of the icon line.
  footerSpacer: {
    flex: 1,
  },
  // Plugin rows sit above the footer's icon line, spaced like the header nav rows.
  footerRows: {
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1.5],
    gap: 2,
  },
  footerIconButton: {
    width: density.iconButton,
    height: density.iconButton,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: theme.spacing[1],
    paddingHorizontal: theme.spacing[1],
  },
  tooltipRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  tooltipText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.popoverForeground,
  },
}));
