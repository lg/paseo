import { Fragment, useMemo, type ReactNode } from "react";
import { usePanelStore } from "@/stores/panel-store";
import { CompactHeader } from "@/components/headers/compact-header";
import type { WorkspaceHeaderMenuMobileProps } from "@/screens/workspace/workspace-header-menu";
import { WorkspaceHeaderProjectRow } from "@/screens/workspace/workspace-header-project-row";
import {
  useWindowLayout,
  resolveWorkspaceActionPlacement,
  resolveWorkspaceBarActions,
  WindowLayoutActions,
} from "@/window-layout";
import { IconButtonChromeProvider } from "@/components/ui/icon-button-chrome";

import type { MobileWorkspaceTabSwitcherProps } from "./tab-switcher";
import { WorkspaceVerticalBarRail } from "./vertical-bar-rail";

export { MobileWorkspaceTabSwitcher } from "./tab-switcher";
export type { MobileWorkspaceTabSwitcherProps } from "./tab-switcher";

interface CompactWorkspaceHeaderProps {
  serverId: string;
  isLoading: boolean;
  title: string;
  subtitle: string;
  isSubtitleDistinct: boolean;
  explorerAction: ReactNode;
  onToggleExplorer: () => void;
  explorerToggleLabel: string;
  explorerToggleAccessibilityState: { expanded: boolean };
  workspaceId: string;
  tabSwitcher: ReactNode;
  inDesktopTitlebar: boolean;
  /** Workspace overflow menu. */
  children: ReactNode;
  /**
   * The screen has a vertical status bar (the iPhone Duo's front screen): the sidebar, tabs and
   * explorer move to the system's vertical bar and the header keeps only the title.
   */
  verticalBar: boolean;
  /** Only the workspace on display owns the vertical bar's items. */
  isFocused: boolean;
  /**
   * What the vertical bar's buttons are built from. Null where something else fills the bar, as
   * the wide layout's rail does, and the header only gives up its own buttons.
   */
  rail: {
    tabSwitcher: MobileWorkspaceTabSwitcherProps;
    workspaceMenu: WorkspaceHeaderMenuMobileProps;
  } | null;
  headerVariant: "compact" | "full";
  isRouteFocused: boolean;
  isCompact: boolean;
}

/** The compact header with the workspace's project row and controls. */
export function CompactWorkspaceHeader({
  isLoading,
  title,
  subtitle,
  isSubtitleDistinct,
  explorerAction,
  onToggleExplorer,
  explorerToggleLabel,
  explorerToggleAccessibilityState,
  workspaceId,
  children,
  tabSwitcher,
  inDesktopTitlebar,
  verticalBar,
  isFocused,
  rail,
  serverId,
  headerVariant,
  isRouteFocused,
  isCompact,
}: CompactWorkspaceHeaderProps) {
  const actionsInBar = resolveWorkspaceActionPlacement(useWindowLayout()) === "vertical-bar";
  const projectRow = useMemo(
    () => (
      <WorkspaceHeaderProjectRow
        subtitle={subtitle}
        isSubtitleDistinct={isSubtitleDistinct}
        serverId={serverId}
        workspaceId={workspaceId}
      />
    ),
    [subtitle, isSubtitleDistinct, serverId, workspaceId],
  );

  if (verticalBar) {
    return (
      <>
        {rail && isFocused ? (
          <WorkspaceVerticalBarRail
            {...rail.tabSwitcher}
            explorerLabel={explorerToggleLabel}
            onToggleExplorer={onToggleExplorer}
            explorerOpen={explorerToggleAccessibilityState.expanded}
            workspaceMenu={rail.workspaceMenu}
          />
        ) : null}
        <CompactHeader
          navigation="none"
          title={title}
          titleTestID="workspace-header-title"
          subtitle={projectRow}
          loading={isLoading}
        />
      </>
    );
  }

  const symbols = {
    "tab-count": tabSwitcher,
    overflow: children,
    explorer: explorerAction,
  };
  const actions = resolveWorkspaceBarActions(headerVariant).map((symbol) => (
    <Fragment key={symbol}>{symbols[symbol]}</Fragment>
  ));

  return (
    <IconButtonChromeProvider value="header-island">
      {headerVariant === "compact" ? (
        <CompactHeader
          navigation="menu"
          inDesktopTitlebar={inDesktopTitlebar}
          title={title}
          titleTestID="workspace-header-title"
          subtitle={projectRow}
          loading={isLoading}
          actions={actionsInBar ? undefined : actions}
        />
      ) : null}
      <WorkspaceWindowActions isRouteFocused={isRouteFocused} isCompact={isCompact}>
        {actions}
      </WorkspaceWindowActions>
    </IconButtonChromeProvider>
  );
}

// Panel changes only affect the portaled controls. Keep their subscription below the
// workspace and header so opening a sidebar does not render the chat or rebuild its actions.
function WorkspaceWindowActions({
  isRouteFocused,
  isCompact,
  children,
}: {
  isRouteFocused: boolean;
  isCompact: boolean;
  children: ReactNode;
}) {
  const active = usePanelStore(
    (state) => isRouteFocused && (!isCompact || state.mobilePanel.target === "agent"),
  );
  return <WindowLayoutActions active={active}>{children}</WindowLayoutActions>;
}
