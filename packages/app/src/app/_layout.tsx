import { useHardwareKeyboardPresent } from "@/keyboard";
import { LaunchScreen, useNativeSplashLaunchCommit } from "@/native-splash";
import {
  WindowLayoutProvider,
  WindowLayoutActionsHost,
  WindowLayoutSurface,
  WindowLayoutDivisionGap,
  useWindowLayout,
  resolveDesktopDivisionLayout,
} from "@/window-layout";
import { AddHostProvider, AddHostFlowHost } from "@/hosts/add-host";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useActiveWorkspaceSelection } from "@/stores/navigation-active-workspace-store";
import { useIsExplorerSidebarOpen } from "@/workspace-tabs/explorer-sidebar";
import { ComposerEditingSessionsProvider } from "@/composer/editing-session";
import { SheetHostScope } from "@/components/ui/isolated-bottom-sheet-modal";
import "@/styles/unistyles";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { PortalProvider } from "@gorhom/portal";
import { LucideProvider } from "lucide-react-native";
import * as Linking from "expo-linking";
import { Stack, useNavigationContainerRef, usePathname, useRouter } from "expo-router";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { AppState, useWindowDimensions, View } from "react-native";
import { GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { StyleSheet, UnistylesRuntime, useUnistyles } from "react-native-unistyles";
import { AppearanceProvider } from "@/appearance/provider";
import { CommandCenter } from "@/command-center/command-center";
import { CommandCenterRootActions } from "@/command-center/root-registration";
import { CommandCenterProvider } from "@/command-center/provider";
import { CommandCenterWorkspaceActions } from "@/command-center/workspace-registration";
import { PluginCommandCenterActions } from "@/plugins/command-center/registration";
import { AddProjectFlowHost } from "@/components/add-project-flow-host";
import { WorktreeSetupCalloutSource } from "@/components/worktree-setup-callout-source";
import { DownloadToast } from "@/components/download-toast";
import { QuittingOverlay } from "@/components/quitting-overlay";
import { KeyboardShortcutsDialog } from "@/components/keyboard-shortcuts-dialog";
import { ChangelogHost } from "@/changelog";
import { OnboardingHost, useIsSetupDecisionPending } from "@/onboarding";
import { AppDiagnosticHost } from "@/components/app-diagnostic-host";
import { AppearanceStyleBoundary } from "@/components/appearance-style-boundary";
import { LeftSidebar } from "@/components/left-sidebar";
import { WindowSidebarMenuToggle } from "@/components/headers/sidebar-menu-toggle";
import { DesktopWindowControls } from "@/components/desktop/window-controls";
import { SidebarModelProvider } from "@/components/sidebar/sidebar-model";
import { WorkspacePinShortcutHandler } from "@/components/workspace-pin-shortcut-handler";
import { WorkspaceArchiveShortcutHandler } from "@/components/workspace-archive-shortcut-handler";
import { WorkspaceRenameHost } from "@/components/workspace-rename-host";
import { ScheduleFormHost } from "@/components/schedules/schedule-form-host";
import { PluginPopoverSheetHost } from "@/plugins";
import { WorkspaceExplorerOpenGesture } from "@/mobile-panels/explorer-open-gesture";
import { ProviderSettingsHost } from "@/components/provider-settings-host";
import { WorkspaceSetupDialog } from "@/components/workspace-setup-dialog";
import { WorkspaceShortcutTargetsSubscriber } from "@/components/workspace-shortcut-targets-subscriber";
import { FloatingPanelPortalHost } from "@/components/ui/floating-panel-portal";
import { HostChooserModal, useHostChooser } from "@/hosts/host-chooser";
import { HostConfirmationSheet } from "@/hosts/host-confirmation-sheet";
import { HEADER_INNER_HEIGHT, useIsCompactFormFactor } from "@/constants/layout";
import {
  canDesktopAppSidebarShare,
  resolveDesktopAppChromeLayout,
  resolveDesktopAppContentMinimum,
  resolveDesktopSidebarVisibility,
  resolveSidebarActivity,
  resolveLeftSidebarPresentation,
} from "@/components/desktop-sidebar-layout";
import { isNative, isWeb } from "@/constants/platform";
import { HorizontalScrollProvider } from "@/contexts/horizontal-scroll-context";
import { SessionProvider } from "@/contexts/session-context";
import { SidebarCalloutProvider } from "@/contexts/sidebar-callout-context";
import { ToastProvider } from "@/contexts/toast-context";
import { VoiceProvider } from "@/contexts/voice-context";
import {
  resolveStartupBlocker,
  resolveStartupNavigationReady,
  startHostRuntimeBootstrap,
  bindHostRuntimeAppState,
  type StartupBlocker,
} from "@/navigation/host-runtime-bootstrap";
import { registerWorkspaceRouteNavigationRef } from "@/navigation/workspace-route-navigation";
import {
  useSettingsRouteEntry,
  useSettingsSidebarPresentation,
} from "@/navigation/settings-presentation";
import { ThemedStack } from "@/navigation/themed-stack";
import { shouldUseDesktopDaemon } from "@/desktop/daemon/desktop-daemon";
import { AgentNavigationListener } from "@/desktop/agent-navigation";
import { LegacyAgentSkillsMigration } from "@/agent-skills/legacy-migration";
import { legacyFavoriteProfileMigration } from "@/agent-profiles/migration";
import { listenToDesktopEvent } from "@/desktop/electron/events";
import { updateDesktopWindowChrome } from "@/desktop/electron/window";
import { getDesktopHost } from "@/desktop/host";
import { loadDesktopSettings } from "@/desktop/settings/desktop-settings";
import { RosettaCalloutSource } from "@/desktop/updates/rosetta-callout-source";
import { UpdateCalloutSource } from "@/desktop/updates/update-callout-source";
import { useActiveWorktreeNewAction } from "@/hooks/use-active-worktree-new-action";
import { useGlobalNewWorkspaceAction } from "@/hooks/use-global-new-workspace-action";
import { useLatchedBoolean } from "@/hooks/use-latched-boolean";
import { useFaviconStatus } from "@/hooks/use-favicon-status";
import { useKeyboardShortcuts } from "@/keyboard/use-shortcuts";
import { reportNativeUserActivity } from "@/hooks/native-user-activity";
import { KeyboardShiftProvider } from "@/keyboard/shift";
import { useCompactWebViewportZoomLock } from "@/hooks/use-compact-web-viewport-zoom-lock";
import { useOpenProject } from "@/hooks/use-open-project";
import { useAppSettings } from "@/hooks/use-settings";
import { useOpenAgentListGesture } from "@/mobile-panels/gestures";
import { MobilePanelsProvider, useIsMobilePanelActive } from "@/mobile-panels/provider";
import {
  KeyboardActionDispatcherProvider,
  useKeyboardActionDispatcher,
} from "@/keyboard/keyboard-action-dispatcher-context";
import { polyfillCrypto } from "@/polyfills/crypto";
import {
  getHostRuntimeStore,
  hasConfiguredLocalDaemonOverride,
  useHostRegistryLoaded,
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
  useHosts,
} from "@/runtime/host-runtime";
import { getDaemonStartService } from "@/runtime/daemon-start-service";
import { usePanelStore, type LeftSidebarPresentation } from "@/stores/panel-store";
import { flushDraftPersistStorage } from "@/stores/draft-store";
import { getNextThemeMode, ICON_STROKE_WIDTH } from "@/styles/theme";
import { useSessionStore } from "@/stores/session-store";
import { WorkspaceLayoutModePublisher } from "@/workspace-tabs/layout-mode-publisher";
import { installWebScrollbarStyles } from "@/styles/install-web-scrollbar-styles";
import type { HostProfile } from "@/types/host-connection";
import {
  useHasWindowChromeObstruction,
  WindowChromeProvider,
  WindowChromeRegion,
  WindowChromeSafeArea,
} from "@/utils/desktop-window";
import {
  buildOpenProjectRoute,
  parseHostWorkspaceRouteFromPathname,
  parseServerIdFromPathname,
} from "@/utils/host-routes";
import { PluginCatalogSync } from "@/plugins";
import { NotificationOpenRouter } from "@/notification-open/react";
import { ensureOsNotificationPermission } from "@/utils/os-notifications";
import { verticalStatusBarEdge } from "@/utils/vertical-status-bar";
import { useMenuScreenRouteToolbar } from "@/vertical-bar/menu-screen-rail";
import { SidebarUnderBarProvider, useSidebarUnderBarWidth } from "@/vertical-bar/sidebar-under-bar";
import { RAIL_SCREEN_OPTIONS } from "@/vertical-bar/rail";

polyfillCrypto();

export interface HostRuntimeBootstrapState {
  splashError: string | null;
  retry: () => void;
  isWaitingForHost: boolean;
  isWaitingForSetup: boolean;
  storeReady: boolean;
  startupBlocker: StartupBlocker;
}

const HostRuntimeBootstrapContext = createContext<HostRuntimeBootstrapState>({
  splashError: null,
  retry: () => {},
  isWaitingForHost: true,
  isWaitingForSetup: false,
  storeReady: false,
  startupBlocker: { kind: "none" },
});

function ManagedDaemonSession({ daemon }: { daemon: HostProfile }) {
  const client = useHostRuntimeClient(daemon.serverId);

  if (!client) {
    return null;
  }

  return (
    <SessionProvider key={daemon.serverId} serverId={daemon.serverId} client={client}>
      <LegacyFavoriteProfileMigrationBootstrap serverId={daemon.serverId} client={client} />
      <PluginCatalogSync serverId={daemon.serverId} client={client} />
    </SessionProvider>
  );
}

function LegacyFavoriteProfileMigrationBootstrap({
  serverId,
  client,
}: {
  serverId: string;
  client: NonNullable<ReturnType<typeof useHostRuntimeClient>>;
}) {
  const serverInfo = useSessionStore((state) => state.sessions[serverId]?.serverInfo ?? null);
  const isConnected = useHostRuntimeIsConnected(serverId);

  useEffect(() => {
    if (!serverInfo || !isConnected) {
      return;
    }
    void legacyFavoriteProfileMigration.migrateHost(serverId, client).catch((error) => {
      console.warn("[AgentProfiles] Failed to migrate legacy favourites", error);
    });
  }, [client, isConnected, serverId, serverInfo]);

  return null;
}

function HostSessionManager() {
  const hosts = useHosts();

  if (hosts.length === 0) {
    return null;
  }

  return (
    <>
      {hosts.map((daemon) => (
        <ManagedDaemonSession key={daemon.serverId} daemon={daemon} />
      ))}
    </>
  );
}

export function useEarliestOnlineHostServerId(): string | null {
  const store = getHostRuntimeStore();
  const subscribe = useCallback(
    (listener: () => void) => {
      const unsubscribeAll = store.subscribeAll(listener);
      const unsubscribeHostList = store.subscribeHostList(listener);
      return () => {
        unsubscribeAll();
        unsubscribeHostList();
      };
    },
    [store],
  );
  return useSyncExternalStore(
    subscribe,
    () => store.getEarliestOnlineHostServerId(),
    () => store.getEarliestOnlineHostServerId(),
  );
}

function useDaemonStartLastError(): string | null {
  const service = getDaemonStartService({ store: getHostRuntimeStore() });
  return useSyncExternalStore(
    (listener) => service.subscribe(listener),
    () => service.getLastError(),
    () => service.getLastError(),
  );
}

function useDaemonStartIsRunning(): boolean {
  const service = getDaemonStartService({ store: getHostRuntimeStore() });
  return useSyncExternalStore(
    (listener) => service.subscribe(listener),
    () => service.isRunning(),
    () => service.isRunning(),
  );
}

// How long the splash waits on top of host startup to learn whether setup opens. A slow host
// lands on the home instead, and setup opens over it once it is decided.
const STARTUP_SETUP_WAIT_TIMEOUT_MS = 3_000;

async function shouldStartBuiltInDaemon(): Promise<boolean> {
  if (!shouldUseDesktopDaemon()) {
    return false;
  }
  if (hasConfiguredLocalDaemonOverride()) {
    return false;
  }
  const settings = await loadDesktopSettings();
  return settings.daemon.manageBuiltInDaemon;
}

function HostRuntimeBootstrapProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    const store = getHostRuntimeStore();
    return bindHostRuntimeAppState(store, AppState);
  }, []);

  const [isWaitingForHost, setIsWaitingForHost] = useState(() => {
    const store = getHostRuntimeStore();
    return !(store.getHostRegistryStatus() === "ready" && store.getHosts().length > 0);
  });
  useEffect(() => {
    let isMounted = true;
    const store = getHostRuntimeStore();
    const daemonStartService = getDaemonStartService({ store });
    void startHostRuntimeBootstrap({
      store,
      daemonStartService,
      shouldStartDaemon: shouldStartBuiltInDaemon,
    }).then(() => {
      if (isMounted) {
        setIsWaitingForHost(false);
      }
      return;
    });
    return () => {
      isMounted = false;
    };
  }, []);

  const anyOnlineHostServerId = useEarliestOnlineHostServerId();
  const daemonStartError = useDaemonStartLastError();
  const daemonStartIsRunning = useDaemonStartIsRunning();
  const isDesktopRuntime = shouldUseDesktopDaemon();
  const startupBlocker = useMemo(
    () =>
      resolveStartupBlocker({
        isDesktopRuntime,
        anyOnlineHostServerId,
        daemonStartIsRunning,
        daemonStartError,
      }),
    [anyOnlineHostServerId, daemonStartError, daemonStartIsRunning, isDesktopRuntime],
  );
  const isSetupDecisionPending = useIsSetupDecisionPending();
  const [hasGivenUpWaitingForSetup, setHasGivenUpWaitingForSetup] = useState(false);
  const isWaitingForSetup = isSetupDecisionPending && !hasGivenUpWaitingForSetup;
  const shouldRunSetupWaitTimer = isWaitingForSetup && startupBlocker.kind === "none";

  useEffect(() => {
    if (!shouldRunSetupWaitTimer) {
      return;
    }
    const handle = setTimeout(() => {
      setHasGivenUpWaitingForSetup(true);
    }, STARTUP_SETUP_WAIT_TIMEOUT_MS);
    return () => {
      clearTimeout(handle);
    };
  }, [shouldRunSetupWaitTimer]);

  const retry = useCallback(() => {
    const daemonStartService = getDaemonStartService({ store: getHostRuntimeStore() });
    void daemonStartService.startIfEnabled({ shouldStart: shouldStartBuiltInDaemon });
  }, []);

  const splashError =
    startupBlocker.kind === "managed-daemon-error" ? startupBlocker.message : null;
  const storeReady = resolveStartupNavigationReady({ startupBlocker });

  const state = useMemo<HostRuntimeBootstrapState>(
    () => ({
      splashError,
      retry,
      isWaitingForHost,
      isWaitingForSetup,
      storeReady,
      startupBlocker,
    }),
    [splashError, retry, isWaitingForHost, isWaitingForSetup, storeReady, startupBlocker],
  );

  return (
    <HostRuntimeBootstrapContext.Provider value={state}>
      {children}
    </HostRuntimeBootstrapContext.Provider>
  );
}

export function useStoreReady(): boolean {
  return useContext(HostRuntimeBootstrapContext).storeReady;
}

export function useHostRuntimeBootstrapState(): HostRuntimeBootstrapState {
  return useContext(HostRuntimeBootstrapContext);
}

const rowStyle = { flex: 1, flexDirection: "row" } as const;
const flexStyle = { flex: 1 } as const;
const MOBILE_WEB_GESTURE_TOUCH_ACTION = isWeb ? "auto" : "pan-y";

interface AppContainerProps {
  children: ReactNode;
  chromeEnabled?: boolean;
}

const WINDOW_SIDEBAR_TOGGLE_HORIZONTAL_PADDING = 12;

/**
 * Screens take over a vertical status bar's strip and keep their own content clear of it (see
 * `VerticalBarStripClearance`). The stack has to reach the screen's edge: a navigation bar that
 * stops short of the strip lays its items out across the top instead of down the bar.
 */
function resolveRootSidePadding(insets: { left: number; right: number }): {
  left: number;
  right: number;
} {
  const barEdge = isNative ? verticalStatusBarEdge(insets) : null;
  return {
    left: barEdge === "left" ? 0 : insets.left,
    right: barEdge === "right" ? 0 : insets.right,
  };
}

function AppContainer({ children, chromeEnabled: chromeEnabledOverride }: AppContainerProps) {
  const keyboardActionDispatcher = useKeyboardActionDispatcher();
  const daemons = useHosts();
  const { settings, updateSettings } = useAppSettings();
  const toggleMobileAgentList = usePanelStore((state) => state.toggleMobileAgentList);
  const toggleDesktopAgentList = usePanelStore((state) => state.toggleDesktopAgentList);
  const exitFocusMode = usePanelStore((state) => state.exitFocusMode);
  const isFocusModeEnabled = usePanelStore((state) => state.desktop.focusModeEnabled);
  const isDesktopAgentListOpen = usePanelStore((state) => state.desktop.agentListOpen);
  const sidebarWidth = usePanelStore((state) => state.sidebarWidth);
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

  const cycleTheme = useCallback(() => {
    const colorScheme = UnistylesRuntime.colorScheme === "dark" ? "dark" : "light";
    void updateSettings({
      themeMode: getNextThemeMode(settings.themeMode, colorScheme),
      legacyPluginThemeId: null,
    });
  }, [settings.themeMode, updateSettings]);

  const isCompactLayout = useIsCompactFormFactor();
  useCompactWebViewportZoomLock(isCompactLayout);
  const pathname = usePathname();
  const isWorkspaceRoute = parseHostWorkspaceRouteFromPathname(pathname) !== null;
  const isWorkspaceFocusModeEnabled = isWorkspaceRoute && isFocusModeEnabled;
  const chromeEnabled = chromeEnabledOverride ?? daemons.length > 0;
  const hasMountedDesktopSidebar = useLatchedBoolean(chromeEnabled);
  const toggleAgentList = isCompactLayout ? toggleMobileAgentList : toggleDesktopAgentList;
  const toggleDesktopSidebars = useCallback(() => {
    // The focused workspace owns its layout key, its checkout, and therefore the
    // only correct answer to "is the explorer open". Let it decide when there is
    // one: the pathname alone cannot identify the active workspace, because
    // desktop cold-starts at "/" and restores the workspace from route params.
    if (keyboardActionDispatcher.dispatch({ id: "sidebar.toggle.both", scope: "sidebar" })) {
      return;
    }
    // Off a workspace route there is no explorer — only the agent list.
    toggleAgentList();
  }, [keyboardActionDispatcher, toggleAgentList]);
  // TODO: stop matching pathname here as a branch. `chromeEnabled` should not
  // conflate workspace/project-specific chrome (sidebar, mobile gesture) with
  // global concerns like keyboard shortcuts. Split those out so settings (and
  // other non-workspace routes) don't need a special-case to keep shortcuts alive.
  const keyboardShortcutsEnabled = chromeEnabled || pathname.startsWith("/settings");

  useKeyboardShortcuts({
    enabled: keyboardShortcutsEnabled,
    isMobile: isCompactLayout,
    isWorkspaceFocusModeEnabled,
    toggleAgentList,
    toggleBothSidebars: toggleDesktopSidebars,
    exitFocusMode,
    cycleTheme,
  });

  useActiveWorktreeNewAction();
  useGlobalNewWorkspaceAction();

  const activeWorkspace = useActiveWorkspaceSelection();
  const explorerVisible = useIsExplorerSidebarOpen({
    isCompact: isCompactLayout,
    workspaceKey: activeWorkspace
      ? `${activeWorkspace.serverId}:${activeWorkspace.workspaceId}`
      : null,
  });
  const appContentMinimumWidth = resolveDesktopAppContentMinimum({
    explorerVisible: isWorkspaceRoute && explorerVisible,
    isSettingsRoute: pathname.includes("/settings"),
  });
  const desktopSidebarMounted = hasMountedDesktopSidebar && !isWorkspaceFocusModeEnabled;
  const desktopSidebarVisible = resolveDesktopSidebarVisibility({
    chromeEnabled,
    isCompactLayout,
    isMounted: desktopSidebarMounted,
    isOpen: isDesktopAgentListOpen,
    divisionLayout,
    canShare: canDesktopAppSidebarShare({
      contentMinimumWidth: appContentMinimumWidth,
      requestedSidebarWidth: sidebarWidth,
      viewportWidth,
    }),
  });
  const { presentation: sidebarPresentation, visible: sidebarVisible } =
    useSettingsSidebarPresentation({
      visible: chromeEnabled,
      presentation: resolveLeftSidebarPresentation({
        chromeEnabled,
        isCompactLayout,
        isFocusModeEnabled: isWorkspaceFocusModeEnabled,
        desktopSidebarVisible,
      }),
    });
  const applyPanelLayout = usePanelStore((state) => state.applyPanelLayout);
  // Publishes the layout to the store, which owns the panel targets each layout allows.
  useLayoutEffect(() => {
    applyPanelLayout({ isCompact: isCompactLayout, leftSidebar: sidebarPresentation });
  }, [applyPanelLayout, isCompactLayout, sidebarPresentation]);
  const sidebarUnderBarWidth = useSidebarUnderBarWidth({
    isCompactLayout,
    sidebarVisible: desktopSidebarVisible,
    sidebarWidth,
  });
  const hasTopLeftWindowControls = useHasWindowChromeObstruction("top-left");
  const appChromeLayout = resolveDesktopAppChromeLayout({
    desktopSidebarRendered: desktopSidebarVisible,
    hasTopLeftWindowControls,
    sidebarControlsEnabled: chromeEnabled && !isWorkspaceFocusModeEnabled,
  });
  const sidebarChrome = (
    <SidebarChrome
      mounted={isCompactLayout ? chromeEnabled : desktopSidebarMounted}
      presentation={sidebarPresentation}
      keyboardShortcutsEnabled={keyboardShortcutsEnabled}
    />
  );
  let themedSidebarChrome = sidebarChrome;
  if (isWeb) {
    themedSidebarChrome = <AppearanceStyleBoundary>{sidebarChrome}</AppearanceStyleBoundary>;
  }
  const rootSidePadding = resolveRootSidePadding(insets);
  const workspaceChrome = (
    <WindowLayoutSurface
      compact={isCompactLayout}
      style={rowStyle}
      leftPadding={rootSidePadding.left}
      rightPadding={rootSidePadding.right}
    >
      <WorkspaceLayoutModePublisher />
      {!isCompactLayout ? (
        <WindowChromeRegion corners={appChromeLayout.sidebarCorners}>
          {themedSidebarChrome}
        </WindowChromeRegion>
      ) : null}
      <WindowLayoutDivisionGap
        layout={divisionLayout}
        sidebarVisible={desktopSidebarVisible}
        compact={isCompactLayout}
      />
      <WorkspaceExplorerOpenGesture enabled={chromeEnabled && isCompactLayout}>
        <WindowChromeRegion
          corners={isCompactLayout && chromeEnabled ? "both" : appChromeLayout.contentCorners}
        >
          <View style={flexStyle}>{children}</View>
        </WindowChromeRegion>
      </WorkspaceExplorerOpenGesture>
    </WindowLayoutSurface>
  );

  // Native panel gesture hosts outlive appearance keys, like native navigators.
  // Their tracked styles update in place; web numeric styles still need remounting.
  const surface = (
    <View style={layoutStyles.surfaceFill}>
      {workspaceChrome}
      <AddHostFlowHost />
      <AppearanceStyleBoundary>
        {!isCompactLayout && appChromeLayout.sidebarToggleOwner === "window" ? (
          <WindowChromeRegion corners="top-left">
            <WindowChromeSafeArea
              placement="inline"
              horizontalPadding={WINDOW_SIDEBAR_TOGGLE_HORIZONTAL_PADDING}
              pointerEvents="box-none"
              style={layoutStyles.windowSidebarToggle}
            >
              <WindowSidebarMenuToggle />
            </WindowChromeSafeArea>
          </WindowChromeRegion>
        ) : null}
        {!isNative ? <DesktopWindowControls /> : null}
        <FloatingPanelPortalHost />
      </AppearanceStyleBoundary>
      {isCompactLayout ? (
        <CompactSidebarHost visible={sidebarVisible} interactive={chromeEnabled}>
          {themedSidebarChrome}
        </CompactSidebarHost>
      ) : null}
      <AppearanceStyleBoundary>
        <DeferredNativeOverlays />
      </AppearanceStyleBoundary>
      {/* Setup changes the theme while it is open, so it stays out of the remount above. Its
          colors are CSS variables and themed props, which update in place, and setup changes no
          font size. */}
      {!isNative ? <OnboardingHost /> : null}
    </View>
  );

  return (
    <AppContainerLifetime
      sidebarGesturesEnabled={sidebarPresentation === "overlay"}
      sidebarUnderBarWidth={sidebarUnderBarWidth}
    >
      <SheetHostScope enabled={isCompactLayout}>{surface}</SheetHostScope>
    </AppContainerLifetime>
  );
}

// Keep native cold-start frame 1 free of closed modal hosts, desktop callouts, and command-center
// action registrations so inlineRequires does not evaluate those subtrees before the workspace paints.
function DeferredNativeOverlays() {
  const [mounted, setMounted] = useState(!isNative);
  useEffect(() => {
    if (mounted) return;
    const timer = setTimeout(() => setMounted(true), 400);
    return () => clearTimeout(timer);
  }, [mounted]);

  if (!mounted) {
    return null;
  }

  return (
    <>
      <HostConfirmationSheet />
      <DownloadToast />
      {!isNative ? <RosettaCalloutSource /> : null}
      {!isNative ? <UpdateCalloutSource /> : null}
      <LegacyAgentSkillsMigration />
      <WorktreeSetupCalloutSource />
      <CommandCenterRootActions />
      <CommandCenterWorkspaceActions />
      <PluginCommandCenterActions />
      <WorkspacePinShortcutHandler />
      <WorkspaceArchiveShortcutHandler />
      <WorkspaceRenameHost />
      <ScheduleFormHost />
      <PluginPopoverSheetHost />
      <CommandCenter />
      <AddProjectFlowHost />
      <HostChooserModal />
      <ProviderSettingsHost />
      <WorkspaceSetupDialog />
      <KeyboardShortcutsDialog />
      <AppDiagnosticHost />
      <ChangelogHost />
      {!isNative ? <QuittingOverlay /> : null}
    </>
  );
}

// Keep native scroll ranges and gesture hosts intact while Settings covers the sidebar.
function CompactSidebarHost({
  visible,
  interactive,
  children,
}: {
  visible: boolean;
  interactive: boolean;
  children: ReactNode;
}) {
  return (
    <View
      collapsable={false}
      style={[
        layoutStyles.compactSidebarHost,
        { opacity: visible ? 1 : 0 },
        // DOM descendants can override pointer-events:none.
        isWeb && !visible && { display: "none" },
      ]}
      pointerEvents={interactive ? "box-none" : "none"}
      accessibilityElementsHidden={!interactive}
      importantForAccessibility={interactive ? "auto" : "no-hide-descendants"}
    >
      {children}
    </View>
  );
}

function AppContainerLifetime({
  children,
  sidebarGesturesEnabled,
  sidebarUnderBarWidth,
}: {
  children: ReactNode;
  sidebarGesturesEnabled: boolean;
  sidebarUnderBarWidth: number;
}) {
  return (
    <SidebarUnderBarProvider value={sidebarUnderBarWidth}>
      <ComposerEditingSessionsProvider>
        <CommandCenterProvider>
          <MobileGestureWrapper chromeEnabled={sidebarGesturesEnabled}>
            {children}
          </MobileGestureWrapper>
        </CommandCenterProvider>
      </ComposerEditingSessionsProvider>
    </SidebarUnderBarProvider>
  );
}

function SidebarChrome({
  mounted,
  presentation,
  keyboardShortcutsEnabled,
}: {
  mounted: boolean;
  presentation: LeftSidebarPresentation;
  keyboardShortcutsEnabled: boolean;
}) {
  const isCompactLayout = useIsCompactFormFactor();
  const isMobileActive = useIsMobilePanelActive("agent-list");
  const isTargetAgentList = usePanelStore((state) => state.mobilePanel.target === "agent-list");
  const overlay = presentation === "overlay";
  const active = resolveSidebarActivity(
    presentation !== "hidden" && presentation !== "suspended",
    overlay,
    isMobileActive,
  );
  // On compact mobile cold starts into a workspace, defer mounting the hidden left sidebar's
  // full workspace list until either the user opens it or the workspace has settled on screen.
  const shouldMountSidebar = !isCompactLayout || active || isTargetAgentList;
  const [hasMountedSidebar, setHasMountedSidebar] = useState(shouldMountSidebar);
  if (shouldMountSidebar && !hasMountedSidebar) {
    setHasMountedSidebar(true);
  }
  useEffect(() => {
    if (hasMountedSidebar) return;
    const timer = setTimeout(() => setHasMountedSidebar(true), 1500);
    return () => clearTimeout(timer);
  }, [hasMountedSidebar]);
  const hardwareKeyboardPresent = useHardwareKeyboardPresent();
  if (!hasMountedSidebar) {
    return null;
  }
  return (
    <SidebarModelProvider
      active={active}
      keyboardNavigationActive={keyboardShortcutsEnabled && hardwareKeyboardPresent}
    >
      {mounted || presentation === "suspended" ? (
        <LeftSidebar active={active} desktopOverlay={overlay && !isCompactLayout} />
      ) : null}
      <WorkspaceShortcutTargetsSubscriber enabled={keyboardShortcutsEnabled} />
    </SidebarModelProvider>
  );
}

function MobileGestureWrapper({
  children,
  chromeEnabled,
}: {
  children: ReactNode;
  chromeEnabled: boolean;
}) {
  const isCompactLayout = useIsCompactFormFactor();
  const openGesture = useOpenAgentListGesture(chromeEnabled);

  return (
    <GestureDetector gesture={openGesture} touchAction={MOBILE_WEB_GESTURE_TOUCH_ACTION}>
      <View
        collapsable={false}
        style={layoutStyles.surfaceFill}
        testID={isCompactLayout ? "compact-shell" : "wide-shell"}
      >
        {children}
      </View>
    </GestureDetector>
  );
}

function ProvidersWrapper({ children }: { children: ReactNode }) {
  return (
    <AppearanceProvider>
      <VoiceProvider>
        {!isNative ? <DesktopWindowControlsSync /> : null}
        <OfferLinkListener />
        <HostSessionManager />
        {!isNative ? <FaviconStatusSync /> : null}
        {children}
      </VoiceProvider>
    </AppearanceProvider>
  );
}

function DesktopWindowControlsSync() {
  const { isLoading } = useAppSettings();
  const { theme } = useUnistyles();
  const surface0 = theme.colors.surface0;

  useEffect(() => {
    if (isLoading || isNative) return;
    void updateDesktopWindowChrome({
      backgroundColor: surface0,
      trafficLightOffsetY: -4,
    }).catch((error) => {
      console.warn("[DesktopWindow] Failed to update window controls overlay", error);
    });
  }, [isLoading, surface0]);

  return null;
}

function OfferLinkListener() {
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    const handleUrl = async (url: string | null) => {
      if (!url) return;
      if (!url.includes("#offer=") && !url.includes("#connect=") && !url.startsWith("relay://"))
        return;
      try {
        const result = await getHostRuntimeStore().importConnectionLink(url, "openProject");
        if (!cancelled && result.status === "connected") router.replace(buildOpenProjectRoute());
      } catch (error) {
        console.warn("[OfferLinkListener] Pairing link failed", error);
      }
    };

    void Linking.getInitialURL()
      .then((url) => handleUrl(url))
      .catch(() => undefined);

    const subscription = Linking.addEventListener("url", (event) => {
      void handleUrl(event.url);
    });

    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [router]);

  return null;
}

interface OpenProjectEventPayload {
  path?: unknown;
}

interface PendingOpenProjectRequest {
  id: number;
  serverId: string;
  path: string;
}

let nextOpenProjectRequestId = 1;

function OpenProjectListener() {
  const chooseHost = useHostChooser();
  const hostRegistryLoaded = useHostRegistryLoaded();
  const [request, setRequest] = useState<PendingOpenProjectRequest | null>(null);
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const openProject = useOpenProject(request?.serverId ?? null);

  const openPathOnChosenHost = useCallback(
    (path: string) => {
      const nextPath = path.trim();
      if (!nextPath) {
        return;
      }

      if (!hostRegistryLoaded) {
        setPendingPath(nextPath);
        return;
      }

      chooseHost({
        title: "Choose host",
        onChooseHost: (serverId) => {
          setRequest({
            id: nextOpenProjectRequestId++,
            serverId,
            path: nextPath,
          });
        },
      });
    },
    [chooseHost, hostRegistryLoaded],
  );

  useEffect(() => {
    if (!hostRegistryLoaded || !pendingPath) {
      return;
    }
    const nextPath = pendingPath;
    setPendingPath(null);
    openPathOnChosenHost(nextPath);
  }, [hostRegistryLoaded, openPathOnChosenHost, pendingPath]);

  useEffect(() => {
    if (!request) {
      return;
    }
    let cancelled = false;
    void openProject(request.path).then((result) => {
      if (cancelled) {
        return null;
      }

      if (!result.ok) {
        setRequest((current) => (current?.id === request.id ? null : current));
        return null;
      }

      setRequest((current) => (current?.id === request.id ? null : current));
      return null;
    });
    return () => {
      cancelled = true;
    };
  }, [openProject, request]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void getDesktopHost()
      ?.getPendingOpenProject?.()
      ?.then((pending) => {
        if (!disposed && pending) {
          openPathOnChosenHost(pending);
        }
        return;
      })
      .catch(() => undefined);

    // Listen for hot-start paths relayed via the second-instance event.
    void listenToDesktopEvent<OpenProjectEventPayload>("open-project", (payload) => {
      if (disposed) {
        return;
      }
      const nextPath = typeof payload?.path === "string" ? payload.path.trim() : "";
      openPathOnChosenHost(nextPath);
    })
      .then((dispose) => {
        if (disposed) {
          dispose();
          return;
        }
        unlisten = dispose;
        return;
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [openPathOnChosenHost]);

  return null;
}

function AppWithSidebar({ children }: { children: ReactNode }) {
  useSettingsRouteEntry();
  const pathname = usePathname();
  const hosts = useHosts();
  const storeReady = useStoreReady();
  const routeServerId = useMemo(() => parseServerIdFromPathname(pathname), [pathname]);
  const routeHasKnownHost =
    routeServerId !== null && hosts.some((host) => host.serverId === routeServerId);
  const shouldShowAppChrome =
    storeReady && (pathname === "/open-project" || pathname === "/new" || routeHasKnownHost);

  return <AppContainer chromeEnabled={shouldShowAppChrome}>{children}</AppContainer>;
}

function FaviconStatusSync() {
  useFaviconStatus();
  return null;
}

const ROOT_STACK_SCREEN_OPTIONS = {
  headerShown: false,
  animation: "none" as const,
};
const ROOT_STACK_NESTED_NAVIGATOR_SCREENS = ["h/[serverId]"] as const;
// Settings owns reactive typography leaves; its scroll and form state survive appearance edits.
const ROOT_STACK_SCREEN_OWNED_APPEARANCE = ["settings/[section]"] as const;

function RootStack() {
  const storeReady = useStoreReady();
  useNativeSplashLaunchCommit();
  // Routes whose screens fill the iPhone Duo's bar get its items before they mount.
  const railToolbar = useMenuScreenRouteToolbar();
  const railOptions = railToolbar ? RAIL_SCREEN_OPTIONS : undefined;
  return (
    <ThemedStack
      screenOptions={ROOT_STACK_SCREEN_OPTIONS}
      nestedNavigatorScreens={ROOT_STACK_NESTED_NAVIGATOR_SCREENS}
      screenOwnedAppearance={ROOT_STACK_SCREEN_OWNED_APPEARANCE}
      sidebarUnderBarClearance
    >
      <Stack.Screen name="index" />
      <Stack.Protected guard={storeReady}>
        <Stack.Screen name="welcome" />
        <Stack.Screen name="settings/index" />
        <Stack.Screen name="settings/[section]" />
        <Stack.Screen name="settings/hosts/index" />
        <Stack.Screen name="new" options={railOptions}>
          {railToolbar}
        </Stack.Screen>
        <Stack.Screen name="open-project" options={railOptions}>
          {railToolbar}
        </Stack.Screen>
      </Stack.Protected>
      <Stack.Screen name="h/[serverId]" options={railOptions}>
        {railToolbar}
      </Stack.Screen>
      <Stack.Screen name="settings/device-hosts/[serverId]" />
      <Stack.Screen name="settings/hosts/[serverId]/index" />
      <Stack.Screen name="settings/hosts/[serverId]/[hostSection]" />
      <Stack.Screen name="settings/hosts/[serverId]/plugins/[pluginId]/index" />
      <Stack.Screen name="settings/hosts/[serverId]/plugins/[pluginId]/[screenId]" />
      <Stack.Screen name="settings/hosts/[serverId]/plugin-directory/[owner]/[slug]" />
      <Stack.Screen name="settings/hosts/[serverId]/projects/index" />
      <Stack.Screen name="settings/hosts/[serverId]/projects/[projectId]" />
      <Stack.Screen name="settings/hosts/[serverId]/providers/[providerId]" />
    </ThemedStack>
  );
}

function WorkspaceRouteNavigationBridge() {
  const navigationRef = useNavigationContainerRef();

  useEffect(() => {
    return registerWorkspaceRouteNavigationRef(navigationRef);
  }, [navigationRef]);

  return null;
}

function AppShell() {
  useEffect(() => {
    if (getDesktopHost()) void ensureOsNotificationPermission();
  }, []);
  return (
    <MobilePanelsProvider>
      <HorizontalScrollProvider>
        {!isNative ? <OpenProjectListener /> : null}
        {!isNative ? <AgentNavigationListener /> : null}
        <AppWithSidebar>
          <WorkspaceRouteNavigationBridge />
          <RootStack />
        </AppWithSidebar>
      </HorizontalScrollProvider>
    </MobilePanelsProvider>
  );
}

function NotificationOpenBridge() {
  const { startupBlocker } = useHostRuntimeBootstrapState();
  return <NotificationOpenRouter startupBlocked={startupBlocker.kind !== "none"} />;
}

function RuntimeProviders({ children }: { children: ReactNode }) {
  return (
    <HostRuntimeBootstrapProvider>
      <NotificationOpenBridge />
      <SidebarCalloutProvider>
        <ProvidersWrapper>{children}</ProvidersWrapper>
      </SidebarCalloutProvider>
    </HostRuntimeBootstrapProvider>
  );
}

// PortalProvider must stay inside normal app-wide context providers.
// `@gorhom/portal` renders portaled children at the host's location in the
// tree, so any context a portaled sheet might consume (QueryClient, theme,
// auth, settings, ...) must wrap PortalProvider, not be wrapped by it.
// BottomSheetModalProvider is the exception: Gorhom modals consume portal
// context and need one shared provider for sibling sheets to stack.
function RootOverlayProviders({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <PortalProvider>
        <BottomSheetModalProvider>
          {children}
          <WindowLayoutActionsHost />
        </BottomSheetModalProvider>
      </PortalProvider>
    </ToastProvider>
  );
}

function RootProviders({ children }: { children: ReactNode }) {
  return (
    <KeyboardActionDispatcherProvider>
      <WindowLayoutProvider>
        <WindowChromeProvider>
          <KeyboardProvider>
            <KeyboardShiftProvider>
              <RootOverlayProviders>{children}</RootOverlayProviders>
            </KeyboardShiftProvider>
          </KeyboardProvider>
        </WindowChromeProvider>
      </WindowLayoutProvider>
    </KeyboardActionDispatcherProvider>
  );
}

function RootAppTree() {
  return (
    <GestureHandlerRootView
      style={flexStyle}
      onTouchStart={reportNativeUserActivity}
      onTouchEnd={reportNativeUserActivity}
    >
      <View style={layoutStyles.surfaceFill}>
        <LucideProvider strokeWidth={ICON_STROKE_WIDTH}>
          <AddHostProvider>
            <RootProviders>
              <RuntimeProviders>
                <AppShell />
              </RuntimeProviders>
            </RootProviders>
          </AddHostProvider>
        </LucideProvider>
      </View>
      <LaunchScreen />
    </GestureHandlerRootView>
  );
}

export default function RootLayout() {
  useEffect(() => installWebScrollbarStyles(), []);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") {
        void flushDraftPersistStorage();
      }
    });
    return () => subscription.remove();
  }, []);

  return <RootAppTree />;
}

const layoutStyles = StyleSheet.create((theme) => ({
  compactSidebarHost: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 },
  surfaceFill: {
    flex: 1,
    backgroundColor: theme.colors.surface0,
  },
  windowSidebarToggle: {
    position: "absolute",
    top: 0,
    left: 0,
    zIndex: 20,
    height: HEADER_INNER_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: theme.borderWidth[1],
    borderBottomColor: "transparent",
  },
}));
