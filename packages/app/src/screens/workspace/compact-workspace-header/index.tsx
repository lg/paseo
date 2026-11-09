import { Fragment, useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CompactHeader } from "@/components/headers/compact-header";
import {
  EXPLORER_TOGGLE_KEYS,
  WorkspaceExplorerToggle,
} from "@/screens/workspace/workspace-explorer-toggle";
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
  onToggleExplorer: () => void;
  explorerToggleLabel: string;
  explorerToggleAccessibilityState: { expanded: boolean };
  workspaceId: string;
  tabSwitcher: ReactNode;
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
  actionsActive: boolean;
}

/** The compact header with the workspace's project row and controls. */
export function CompactWorkspaceHeader({
  isLoading,
  title,
  subtitle,
  isSubtitleDistinct,
  onToggleExplorer,
  explorerToggleLabel,
  explorerToggleAccessibilityState,
  workspaceId,
  children,
  tabSwitcher,
  verticalBar,
  isFocused,
  rail,
  serverId,
  headerVariant,
  actionsActive,
}: CompactWorkspaceHeaderProps) {
  const { t } = useTranslation();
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
    explorer: (
      <WorkspaceExplorerToggle
        onPress={onToggleExplorer}
        label={explorerToggleLabel}
        tooltipLabel={t("workspace.tabs.explorerSidebar.toggle")}
        tooltipKeys={EXPLORER_TOGGLE_KEYS}
        accessibilityState={explorerToggleAccessibilityState}
        mobile
      />
    ),
  };
  const actions = resolveWorkspaceBarActions(headerVariant).map((symbol) => (
    <Fragment key={symbol}>{symbols[symbol]}</Fragment>
  ));

  return (
    <IconButtonChromeProvider value="header-island">
      {headerVariant === "compact" ? (
        <CompactHeader
          navigation="menu"
          title={title}
          titleTestID="workspace-header-title"
          subtitle={projectRow}
          loading={isLoading}
          actions={actionsInBar ? undefined : actions}
        />
      ) : null}
      <WindowLayoutActions active={actionsActive}>{actions}</WindowLayoutActions>
    </IconButtonChromeProvider>
  );
}
