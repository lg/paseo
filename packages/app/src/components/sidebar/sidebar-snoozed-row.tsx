import { memo, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  AlarmClock,
  AlarmClockOff,
  GitBranch,
  GitPullRequest,
  MoreVertical,
  Server,
} from "lucide-react-native";
import { ProjectIconView } from "@/components/project-icon-view";
import {
  sidebarDrawerRowActionStyle,
  type SidebarDrawerDetailItem,
  SidebarDrawerRow,
  SidebarDrawerRowAction,
  SidebarDrawerRowTime,
} from "@/components/sidebar/sidebar-drawer-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isNative, isWeb } from "@/constants/platform";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import type { HostBadgeModel } from "@/hosts/appearance";
import { SidebarFlipRow } from "@/components/sidebar/sidebar-row-flipper";
import { HostCornerBadge } from "@/hosts/host-corner-badge";
import { formatScheduledRunTime } from "@/schedules/sidebar-scheduled";
import {
  navigateToWorkspace,
  useActiveWorkspaceSelection,
} from "@/stores/navigation-active-workspace-store";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import { projectIconPlaceholderLabelFromDisplayName } from "@/utils/project-display-name";
import { getForgePresentation, normalizeForge } from "@/git/forge";
import { useHostFeature } from "@/runtime/host-features";
import {
  isPendingChangeRequestWorkspaceSnooze,
  type WorkspaceSnoozeChangeRequestOption,
  type WorkspaceSnoozeChoice,
} from "@/workspace/snooze";
import { SnoozeMenuSubTrigger, useWorkspaceSnoozeMenuPages } from "@/workspace/snooze-menu";
import { useWorkspaceSnooze } from "@/workspace/use-workspace-snooze";

const HOST_BADGE_SIZE = 10;

const ThemedAlarmClock = withUnistyles(AlarmClock);
const ThemedAlarmClockOff = withUnistyles(AlarmClockOff);
const ThemedGitBranch = withUnistyles(GitBranch);
const ThemedGitPullRequest = withUnistyles(GitPullRequest);
const ThemedServer = withUnistyles(Server);
const ThemedMoreVertical = withUnistyles(MoreVertical);
const foregroundColorMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const wakeMenuIcon = (
  <ThemedAlarmClockOff size={ICON_SIZE.sm} uniProps={foregroundMutedColorMapping} />
);

/**
 * A snoozed workspace in the Scheduled drawer, among the schedules: when it wakes, and under its
 * name that it is snoozed and where. Pressing it opens the workspace. Hovering swaps the time for
 * wake now and a menu that also changes the time.
 */
export const SnoozedWorkspaceRow = memo(function SnoozedWorkspaceRow({
  workspace,
  now,
  showHost,
  serverName,
  iconDataUri,
  hostBadge,
  onWorkspacePress,
}: {
  workspace: SidebarWorkspaceEntry;
  now: Date;
  showHost: boolean;
  serverName: string;
  iconDataUri: string | null;
  hostBadge: HostBadgeModel | null;
  onWorkspacePress?: () => void;
}) {
  const { t } = useTranslation();
  const { serverId, workspaceId, workspaceKey } = workspace;
  const isCompact = useIsCompactFormFactor();
  const isTouch = isNative || isCompact;
  const [menuOpen, setMenuOpen] = useState(false);
  const activeWorkspaceSelection = useActiveWorkspaceSelection();
  const selected =
    activeWorkspaceSelection?.serverId === serverId &&
    activeWorkspaceSelection?.workspaceId === workspaceId;

  const snooze = useWorkspaceSnooze();
  const supportsSnoozeChangeRequest = useHostFeature(serverId, "workspaceSnoozeChangeRequest");
  const isWaitingOnChangeRequest = isPendingChangeRequestWorkspaceSnooze(
    workspace.changeRequestSnooze,
  );
  const handleWake = useCallback(
    () => snooze({ serverId, workspaceId }, null),
    [serverId, snooze, workspaceId],
  );
  const handleChangeTime = useCallback(
    (choice: WorkspaceSnoozeChoice) => snooze({ serverId, workspaceId }, choice),
    [serverId, snooze, workspaceId],
  );
  const handlePress = useCallback(() => {
    onWorkspacePress?.();
    navigateToWorkspace({ serverId, workspaceId });
  }, [onWorkspacePress, serverId, workspaceId]);

  const forgePresentation = useMemo(
    () => getForgePresentation(normalizeForge(workspace.prHint?.forge)),
    [workspace.prHint?.forge],
  );

  const detail = useMemo<SidebarDrawerDetailItem[]>(
    () => [
      isWaitingOnChangeRequest
        ? {
            key: "snoozed",
            Icon: ThemedGitPullRequest,
            text: t("workspaceSnooze.waitingOnPr", {
              context: forgePresentation.changeRequestContext,
            }),
          }
        : { key: "snoozed", Icon: ThemedAlarmClock, text: t("workspaceSnooze.snoozed") },
      {
        key: "branch",
        Icon: ThemedGitBranch,
        text: workspace.currentBranch ?? workspace.workspaceDirectoryLabel,
      },
      ...(showHost ? [{ key: "host", Icon: ThemedServer, text: serverName }] : []),
    ],
    [
      forgePresentation.changeRequestContext,
      isWaitingOnChangeRequest,
      serverName,
      showHost,
      t,
      workspace.currentBranch,
      workspace.workspaceDirectoryLabel,
    ],
  );

  const renderIcon = useCallback(
    (isHovered: boolean) => (
      <>
        <ProjectIconView
          iconDataUri={iconDataUri}
          initial={projectIconPlaceholderLabelFromDisplayName(workspace.projectName)
            .charAt(0)
            .toUpperCase()}
          projectViewKey={workspace.projectViewKey}
          size={ICON_SIZE.md}
          textStyle={styles.iconFallbackText}
        />
        {hostBadge ? (
          <HostCornerBadge
            badge={hostBadge}
            size={HOST_BADGE_SIZE}
            backdrop={isHovered ? "surfaceSidebarHover" : "surfaceSidebar"}
            style={styles.hostBadgePosition}
            testID={`sidebar-snoozed-host-badge-${workspaceKey}`}
          />
        ) : null}
      </>
    ),
    [hostBadge, iconDataUri, workspace.projectName, workspace.projectViewKey, workspaceKey],
  );

  const changeRequestOption = useMemo<WorkspaceSnoozeChangeRequestOption | null>(() => {
    if (
      isWaitingOnChangeRequest ||
      !supportsSnoozeChangeRequest ||
      workspace.prHint?.state !== "open"
    ) {
      return null;
    }
    return {
      url: workspace.prHint.url,
      number: workspace.prHint.number,
      forge: workspace.prHint.forge,
    };
  }, [isWaitingOnChangeRequest, supportsSnoozeChangeRequest, workspace.prHint]);

  const menu = useMemo(
    () => (
      <SnoozedRowMenu
        workspace={workspace}
        open={menuOpen}
        onOpenChange={setMenuOpen}
        onWake={handleWake}
        onChangeTime={handleChangeTime}
        changeRequestOption={changeRequestOption}
      />
    ),
    [changeRequestOption, handleChangeTime, handleWake, menuOpen, workspace],
  );
  const wakeTime = formatSnoozedRowWakeLabel({
    isWaitingOnChangeRequest,
    prHint: workspace.prHint,
    snoozedUntil: workspace.snoozedUntil,
    forgePresentation,
    now,
    t,
  });
  const renderTouchTrailing = useCallback(
    () => (
      <View style={styles.touchTrailing}>
        <SidebarDrawerRowTime label={wakeTime} />
        {menu}
      </View>
    ),
    [menu, wakeTime],
  );
  const renderActions = useCallback(
    () => (
      <>
        {isTouch ? null : (
          <SidebarDrawerRowAction
            renderIcon={renderWakeIcon}
            label={t("workspaceSnooze.wakeNow")}
            pending={false}
            disabled={false}
            onPress={handleWake}
            testID={`sidebar-snoozed-wake-${workspaceKey}`}
          />
        )}
        {menu}
      </>
    ),
    [handleWake, isTouch, menu, t, workspaceKey],
  );

  return (
    <SidebarFlipRow flipKey={`snoozed:${workspaceKey}`}>
      <SidebarDrawerRow
        renderIcon={renderIcon}
        label={workspace.name}
        detail={detail}
        trailingLabel={wakeTime}
        renderTrailing={isTouch ? renderTouchTrailing : undefined}
        renderActions={renderActions}
        actionCount={isTouch ? 1 : 2}
        actionsPending={!isTouch && menuOpen}
        showActionsOnHover={!isTouch}
        selected={selected}
        onPress={handlePress}
        accessibilityLabel={`${workspace.projectName}, ${workspace.name}, ${t("workspaceSnooze.snoozed")}`}
        testID={`sidebar-snoozed-row-${workspaceKey}`}
      />
    </SidebarFlipRow>
  );
});

function SnoozedRowMenu({
  workspace,
  open,
  onOpenChange,
  onWake,
  onChangeTime,
  changeRequestOption,
}: {
  workspace: SidebarWorkspaceEntry;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onWake: () => void;
  onChangeTime: (choice: WorkspaceSnoozeChoice) => void;
  changeRequestOption: WorkspaceSnoozeChangeRequestOption | null;
}) {
  const { t } = useTranslation();
  const pages = useWorkspaceSnoozeMenuPages(onChangeTime, changeRequestOption);
  return (
    <DropdownMenu compactMode="sheet" open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        hitSlop={2}
        style={sidebarDrawerRowActionStyle}
        accessibilityRole={isWeb ? undefined : "button"}
        accessibilityLabel={t("sidebar.workspace.actions.menu")}
        testID={`sidebar-snoozed-kebab-${workspace.workspaceKey}`}
      >
        {renderKebabIcon}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" width={220} pages={pages} sheetTitle={workspace.name}>
        <DropdownMenuItem
          leading={wakeMenuIcon}
          onSelect={onWake}
          testID={`sidebar-snoozed-menu-wake-${workspace.workspaceKey}`}
        >
          {t("workspaceSnooze.wakeNow")}
        </DropdownMenuItem>
        <SnoozeMenuSubTrigger
          label={t("workspaceSnooze.changeTime")}
          testID={`sidebar-snoozed-menu-change-time-${workspace.workspaceKey}`}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function formatSnoozedRowWakeLabel(input: {
  isWaitingOnChangeRequest: boolean;
  prHint: SidebarWorkspaceEntry["prHint"];
  snoozedUntil: string | null;
  forgePresentation: ReturnType<typeof getForgePresentation>;
  now: Date;
  t: ReturnType<typeof useTranslation>["t"];
}): string {
  if (!input.isWaitingOnChangeRequest) {
    return formatScheduledRunTime(input.snoozedUntil, input.now);
  }
  if (input.prHint) {
    return `${input.forgePresentation.changeRequestAbbrev} ${input.forgePresentation.numberPrefix}${input.prHint.number}`;
  }
  return input.t("workspaceSnooze.onPrUpdate", {
    context: input.forgePresentation.changeRequestContext,
  });
}

function renderWakeIcon({ hovered }: { hovered?: boolean }) {
  return (
    <ThemedAlarmClockOff
      size={ICON_SIZE.sm}
      uniProps={hovered ? foregroundColorMapping : foregroundMutedColorMapping}
    />
  );
}

function renderKebabIcon({ hovered }: { hovered?: boolean }) {
  return (
    <ThemedMoreVertical
      size={ICON_SIZE.sm}
      uniProps={hovered ? foregroundColorMapping : foregroundMutedColorMapping}
    />
  );
}

const styles = StyleSheet.create({
  // Overhangs the icon's bottom-left corner, by the same amount as the status badge on live rows.
  hostBadgePosition: {
    left: -4,
    bottom: -4,
  },
  iconFallbackText: {
    fontSize: 9,
  },
  touchTrailing: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
});
