import { router } from "expo-router";
import { FolderPlus, GitBranch, Server, Settings, type LucideIcon } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  Pressable,
  StyleSheet as RNStyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { Gesture } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { TitlebarDragRegion } from "@/components/desktop/titlebar-drag-region";
import { SidebarCloseButton } from "@/components/headers/sidebar-close-button";
import { resolveDesktopSidebarWidth } from "@/components/desktop-sidebar-layout";
import {
  SIDEBAR_RESIZE_ACTIVATION_OFFSET,
  SIDEBAR_RESIZE_FAIL_OFFSET,
} from "@/components/sidebar-resize-handle-layout";
import { HostPicker } from "@/components/hosts/host-picker";
import { SidebarSeparator } from "@/components/sidebar/sidebar-separator";
import { SidebarNavRows } from "@/components/sidebar/sidebar-nav-rows";
import { SidebarFooterIconHighlight } from "@/components/sidebar/sidebar-footer-icon-highlight";
import { SidebarHelpMenu } from "@/components/sidebar/sidebar-help-menu";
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
import { useOpenAddProject } from "@/hooks/use-open-add-project";
import { useShortcutKeys } from "@/hooks/use-shortcut-keys";
import {
  type SidebarProjectEntry,
  type SidebarWorkspaceEntry,
} from "@/hooks/use-sidebar-workspaces-list";
import { density } from "@/styles/density";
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
import { useCloseAgentListGesture } from "@/mobile-panels/gestures";
import { MobilePanelOverlay } from "@/mobile-panels/presentation";
import { buildSettingsAddHostRoute, buildSettingsRoute } from "@/utils/host-routes";
import { openHostOverview } from "@/navigation/settings-navigation";
import { SidebarAgentListSkeleton } from "./sidebar-agent-list-skeleton";
import { SidebarCalloutSlot } from "./sidebar-callout-slot";
import { SidebarWorkspaceList } from "./sidebar-workspace-list";
import { useHasVerticalBarRail } from "@/vertical-bar/rail";
import { useHasWideVerticalBarRail } from "@/vertical-bar/has-rail";
import { useIsSidebarUnderBar } from "@/vertical-bar/sidebar-under-bar";
import { useKeyboardShift } from "@/keyboard/shift";
import { resolveVerticalBarBottomInset } from "@/utils/vertical-status-bar";

type SidebarTheme = ReturnType<typeof useUnistyles>["theme"];

// The chrome row's padding beside the window controls, or at the window's edge without them.
const DESKTOP_CHROME_ROW_PADDING = 8;

const DEV_BUILD_LABEL = process.env.EXPO_PUBLIC_PASEO_DEV_BUILD_LABEL?.trim() || null;

interface SidebarSharedProps {
  theme: SidebarTheme;
  workspaceGroups: SidebarWorkspaceGroup[];
  snoozedWorkspaces: SidebarWorkspaceEntry[];
  projectIconTargets: SidebarProjectIconTarget[];
  pinnedGroups: PinnedSidebarGroups;
  projects: SidebarProjectEntry[];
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
}

export const LeftSidebar = memo(function LeftSidebar({ active }: { active: boolean }) {
  const { theme } = useUnistyles();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const hasVerticalBarRail = useHasVerticalBarRail();
  const isCompactLayout = useIsCompactFormFactor();
  const showMobileAgent = usePanelStore((state) => state.showMobileAgent);

  const {
    projects,
    hasProjectsBeforeFilter,
    workspaceEntriesByKey,
    isInitialLoad,
    workspaceGroups,
    snoozedWorkspaces,
    projectIconTargets,
    pinnedGroups,
    shortcutModel,
  } = useSidebarModel();
  const { shortcutIndexByWorkspaceKey } = shortcutModel;

  const openProjectPicker = useOpenAddProject();

  const handleOpenProjectMobile = useCallback(() => {
    void openProjectPicker();
  }, [openProjectPicker]);

  const handleOpenProjectDesktop = useCallback(() => {
    void openProjectPicker();
  }, [openProjectPicker]);

  const handleSettingsMobile = useCallback(() => {
    showMobileAgent();
    router.push(buildSettingsRoute());
  }, [showMobileAgent]);

  const handleSettingsDesktop = useCallback(() => {
    router.push(buildSettingsRoute());
  }, []);

  const handleAddHostMobile = useCallback(() => {
    showMobileAgent();
    router.push(buildSettingsAddHostRoute(Date.now()));
  }, [showMobileAgent]);

  const handleAddHostDesktop = useCallback(() => {
    router.push(buildSettingsAddHostRoute(Date.now()));
  }, []);

  const handleOpenHostSettingsMobile = useCallback(
    (serverId: string) => {
      showMobileAgent();
      openHostOverview(serverId);
    },
    [showMobileAgent],
  );

  const handleOpenHostSettingsDesktop = useCallback((serverId: string) => {
    openHostOverview(serverId);
  }, []);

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
    pinnedGroups,
    projects,
    hasProjectsBeforeFilter,
    workspaceEntriesByKey,
    isInitialLoad,
    shortcutIndexByWorkspaceKey,
    labels,
  };

  if (isCompactLayout) {
    return (
      <RetainedPanelActivity active={active}>
        <MobileSidebar
          {...sharedProps}
          active={active}
          insetsTop={insets.top}
          insetsBottom={resolveVerticalBarBottomInset(insets)}
          railInset={hasVerticalBarRail ? insets.right : 0}
          closeSidebar={showMobileAgent}
          handleOpenProject={handleOpenProjectMobile}
          handleSettings={handleSettingsMobile}
          handleAddHost={handleAddHostMobile}
          handleOpenHostSettings={handleOpenHostSettingsMobile}
        />
      </RetainedPanelActivity>
    );
  }

  return (
    <RetainedPanelActivity active={active}>
      <DesktopSidebar
        {...sharedProps}
        insetsTop={insets.top}
        active={active}
        handleOpenProject={handleOpenProjectDesktop}
        handleSettings={handleSettingsDesktop}
        handleAddHost={handleAddHostDesktop}
        handleOpenHostSettings={handleOpenHostSettingsDesktop}
      />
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
      onOpenHostSettings={onOpenHostSettings}
      searchable
      desktopPlacement="top-start"
      desktopMinWidth={240}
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

  // With its buttons in the vertical bar, the footer is only the plugin rows, if any.
  if (buttonsInRail) {
    return <SidebarFooterRows onBeforeNavigate={onBeforeNavigate} standalone />;
  }

  // One line of icons: Add project, Hosts, then Help and Settings at the end.
  return (
    <View style={styles.footerContainer} testID="sidebar-footer">
      <SidebarFooterRows onBeforeNavigate={onBeforeNavigate} />
      <View style={styles.sidebarFooter} testID="sidebar-footer-bottom-line">
        <FooterIconButton
          onPress={handleOpenProject}
          testID="sidebar-add-project"
          label={labels.addProject}
          icon={FolderPlus}
          shortcutKeys={newAgentKeys}
        />
        <SidebarHostPicker
          label={labels.hosts}
          onAddHost={handleAddHost}
          onOpenHostSettings={handleOpenHostSettings}
        />
        <View style={styles.footerSpacer} />
        <SidebarHelpMenu />
        <FooterIconButton
          onPress={handleSettings}
          testID="sidebar-settings"
          label={labels.settings}
          icon={Settings}
          shortcutKeys={settingsKeys}
        />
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
  pinnedGroups,
  projects,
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
  const { gesture: closeGesture, gestureRef: closeGestureRef } = useCloseAgentListGesture();

  const handleWorkspacePress = useCallback(() => {
    closeSidebar();
  }, [closeSidebar]);

  const firstRowLeading = useMemo(() => <StagePill style={styles.mobileStagePill} />, []);

  const firstRowTrailing = useMemo(
    () => (
      <View style={styles.mobileTopActions}>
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
    [labels.closeSidebar, closeSidebar],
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
        <SidebarNavRows
          style={styles.sidebarHeaderGroup}
          onBeforeNavigate={closeSidebar}
          firstRowLeading={firstRowLeading}
          firstRowTrailing={railInset > 0 ? null : firstRowTrailing}
        />

        {isInitialLoad ? (
          <SidebarAgentListSkeleton />
        ) : (
          <SidebarWorkspaceList
            shortcutIndexByWorkspaceKey={shortcutIndexByWorkspaceKey}
            workspaceGroups={workspaceGroups}
            snoozedWorkspaces={snoozedWorkspaces}
            projectIconTargets={projectIconTargets}
            pinnedGroups={pinnedGroups}
            projects={projects}
            hasProjectsBeforeFilter={hasProjectsBeforeFilter}
            workspaceEntriesByKey={workspaceEntriesByKey}
            onWorkspacePress={handleWorkspacePress}
            parentGestureRef={closeGestureRef}
            dragGestureHostActive={active}
          />
        )}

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

function noop() {}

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
  pinnedGroups,
  projects,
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
}: DesktopSidebarProps) {
  const sidebarWidth = usePanelStore((state) => state.sidebarWidth);
  const setSidebarWidth = usePanelStore((state) => state.setSidebarWidth);
  const hasWideRail = useHasWideVerticalBarRail(false);
  // Under the bar the sidebar draws over the screens, which paint its color behind it. It lets
  // touches through where it's empty, so the bar's buttons above it stay tappable.
  const underBar = useIsSidebarUnderBar();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const viewportWidth = windowWidth - insets.left - insets.right;
  const visibleSidebarWidth = resolveDesktopSidebarWidth({
    requestedWidth: sidebarWidth,
    viewportWidth,
  });

  const startWidthRef = useRef(visibleSidebarWidth);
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
          startWidthRef.current = visibleSidebarWidth - event.translationX;
          resizeWidth.value = visibleSidebarWidth;
        })
        .onUpdate((event) => {
          // Dragging right (positive translationX) increases width
          const newWidth = startWidthRef.current + event.translationX;
          resizeWidth.value = resolveDesktopSidebarWidth({
            requestedWidth: newWidth,
            viewportWidth,
          });
        })
        .onEnd(() => {
          runOnJS(setSidebarWidth)(resizeWidth.value);
        })
        .onFinalize(() => {
          scheduleOnRN(hideResizeGrip);
        }),
    [
      hideResizeGrip,
      resizeWidth,
      setSidebarWidth,
      showResizeGrip,
      viewportWidth,
      visibleSidebarWidth,
    ],
  );

  const resizeAnimatedStyle = useAnimatedStyle(() => ({
    width: resizeWidth.value,
  }));

  const desktopSidebarStyle = useMemo(
    () => [
      staticStyles.desktopSidebar,
      underBar && staticStyles.desktopSidebarUnderBar,
      !active && staticStyles.desktopSidebarHidden,
      resizeAnimatedStyle,
    ],
    [active, resizeAnimatedStyle, underBar],
  );
  const desktopSidebarBorderStyle = useMemo(
    () => [
      styles.desktopSidebarBorder,
      underBar && staticStyles.transparent,
      { flex: 1, paddingTop: insetsTop, paddingBottom: insets.bottom },
    ],
    [insetsTop, insets.bottom, underBar],
  );
  const sidebarHeaderGroupStyle = useMemo(
    () => [styles.sidebarHeaderGroup, styles.sidebarHeaderGroupBelowChrome],
    [],
  );
  const hasTrafficLights = useHasOwnedWindowChromeObstruction("top-left");
  return (
    <Animated.View
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? "auto" : "no-hide-descendants"}
      pointerEvents={resolveDesktopSidebarPointerEvents(active, underBar)}
      style={desktopSidebarStyle}
    >
      <View
        pointerEvents={underBar ? "box-none" : "auto"}
        style={desktopSidebarBorderStyle}
        testID="left-sidebar"
      >
        <View pointerEvents={underBar ? "box-none" : "auto"} style={styles.sidebarDragArea}>
          {/* The top row shares the window controls' line where the sidebar owns that corner, and
            holds Search and the new workspace menu at its right edge. */}
          <WindowChromeSafeArea
            placement="inline"
            horizontalPadding={DESKTOP_CHROME_ROW_PADDING}
            pointerEvents={underBar ? "box-none" : undefined}
            style={styles.desktopChromeRow}
          >
            <TitlebarDragRegion />
            {/* The window draws the sidebar toggle over this row beside the traffic lights. */}
            {hasTrafficLights ? <View style={headerIconSlotStyle.slot} /> : null}
            <StagePill style={styles.desktopStagePill} />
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
            {hasWideRail ? null : <SidebarNewWorkspaceMenu />}
          </WindowChromeSafeArea>
          {hasWideRail ? <SidebarRailMenusSource onBeforeNavigate={noop} /> : null}
          <SidebarNavRows style={sidebarHeaderGroupStyle} />
        </View>

        {isInitialLoad ? (
          <SidebarAgentListSkeleton />
        ) : (
          <SidebarWorkspaceList
            shortcutIndexByWorkspaceKey={shortcutIndexByWorkspaceKey}
            workspaceGroups={workspaceGroups}
            snoozedWorkspaces={snoozedWorkspaces}
            projectIconTargets={projectIconTargets}
            pinnedGroups={pinnedGroups}
            projects={projects}
            hasProjectsBeforeFilter={hasProjectsBeforeFilter}
            workspaceEntriesByKey={workspaceEntriesByKey}
          />
        )}

        <SidebarCalloutSlot />

        <SidebarFooter
          handleOpenProject={handleOpenProject}
          handleSettings={handleSettings}
          labels={labels}
          handleAddHost={handleAddHost}
          handleOpenHostSettings={handleOpenHostSettings}
          buttonsInRail={hasWideRail}
        />
        <SidebarKeyboardSpacer />

        <SidebarResizeHandle
          edge="right"
          gesture={resizeGesture}
          pressed={resizePressed}
          testID="left-sidebar-resize-handle"
        />
      </View>
    </Animated.View>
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
  sidebarHeaderGroup: {
    paddingTop: theme.spacing[2],
    gap: 2,
    paddingBottom: theme.spacing[1.5],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  sidebarHeaderGroupBelowChrome: {
    paddingTop: 0,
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
  mobileTopActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    marginRight: theme.spacing[2],
  },
  desktopSidebarBorder: {
    borderRightWidth: 1,
    borderRightColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceSidebar,
  },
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
  // Pushes Search and the new workspace menu to the right, so the pill sits after the traffic lights.
  desktopStagePill: {
    marginRight: "auto",
  },
  mobileStagePill: {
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
  sidebarFooter: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: theme.spacing[2],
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
