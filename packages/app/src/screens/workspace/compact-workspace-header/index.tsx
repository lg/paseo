import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { CompactHeader } from "@/components/headers/compact-header";
import {
  EXPLORER_TOGGLE_KEYS,
  WorkspaceExplorerToggle,
} from "@/screens/workspace/workspace-explorer-toggle";
import {
  WorkspaceHeaderMenuMobile,
  type WorkspaceHeaderMenuMobileProps,
} from "@/screens/workspace/workspace-header-menu";
import { WorkspaceHeaderProjectRow } from "@/screens/workspace/workspace-header-project-row";

import { MobileWorkspaceTabSwitcher, type MobileWorkspaceTabSwitcherProps } from "./tab-switcher";
import { WorkspaceVerticalBarRail } from "./vertical-bar-rail";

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
  tabSwitcher: MobileWorkspaceTabSwitcherProps;
  /** The workspace actions menu, after the tab switcher. */
  workspaceMenu: WorkspaceHeaderMenuMobileProps;
  /**
   * The screen has a vertical status bar (the iPhone Duo's front screen): the sidebar, tabs and
   * explorer move to the system's vertical bar and the header keeps only the title.
   */
  verticalBar: boolean;
  /** Only the workspace on display owns the vertical bar's items. */
  isFocused: boolean;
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
  tabSwitcher,
  workspaceMenu,
  verticalBar,
  isFocused,
  serverId,
}: CompactWorkspaceHeaderProps) {
  const { t } = useTranslation();
  const projectRow = useMemo(
    () => (
      <WorkspaceHeaderProjectRow
        subtitle={subtitle}
        isSubtitleDistinct={isSubtitleDistinct}
        serverId={serverId}
        workspaceId={workspaceMenu.workspaceId}
      />
    ),
    [subtitle, isSubtitleDistinct, serverId, workspaceMenu.workspaceId],
  );

  const workspaceMenuButton = useMemo(
    () => <WorkspaceHeaderMenuMobile {...workspaceMenu} />,
    [workspaceMenu],
  );
  if (verticalBar) {
    return (
      <>
        {isFocused ? (
          <WorkspaceVerticalBarRail
            {...tabSwitcher}
            explorerLabel={explorerToggleLabel}
            onToggleExplorer={onToggleExplorer}
            explorerOpen={explorerToggleAccessibilityState.expanded}
            workspaceMenu={workspaceMenu}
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

  const actions = (
    <>
      <MobileWorkspaceTabSwitcher {...tabSwitcher} />
      {workspaceMenuButton}
      <WorkspaceExplorerToggle
        onPress={onToggleExplorer}
        label={explorerToggleLabel}
        tooltipLabel={t("workspace.tabs.explorerSidebar.toggle")}
        tooltipKeys={EXPLORER_TOGGLE_KEYS}
        accessibilityState={explorerToggleAccessibilityState}
        mobile
      />
    </>
  );

  return (
    <CompactHeader
      navigation="menu"
      title={title}
      titleTestID="workspace-header-title"
      subtitle={projectRow}
      loading={isLoading}
      actions={actions}
    />
  );
}
