import {
  Pressable,
  Text,
  type GestureResponderEvent,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useCallback, useMemo, useState, type MutableRefObject } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { Theme } from "@/styles/theme";
import { type GestureType } from "react-native-gesture-handler";
import { ExternalLink } from "lucide-react-native";
import {
  SidebarRowFlipper,
  skipNextSidebarRowFlip,
} from "@/components/sidebar/sidebar-row-flipper";
import { SidebarArchivedWorkspaces } from "@/components/sidebar/sidebar-archived-workspaces";
import { SidebarScheduled } from "@/components/sidebar/sidebar-scheduled";
import { useArchivedWorkspaces } from "@/workspace/use-archived-workspaces";
import { useHosts } from "@/runtime/host-runtime";
import type { PinnedSidebarGroups } from "@/hooks/use-sidebar-pins";
import { useSidebarWorkspacePinController } from "@/hooks/use-sidebar-workspace-pin";
import { useHostFeatureMap } from "@/runtime/host-features";
import { useProjectIcons } from "@/projects/icons";
import {
  shouldShowSidebarHostLabels,
  type SidebarProjectEntry,
  type SidebarWorkspaceEntry,
  type SidebarWorkspacePlacement,
} from "@/hooks/use-sidebar-workspaces-list";
import { useSidebarOrderStore } from "@/stores/sidebar-order-store";
import { useShowShortcutBadges } from "@/hooks/use-show-shortcut-badges";
import { getForgePresentation, normalizeForge } from "@/git/forge";
import { hasVisibleOrderChanged, mergeWithRemainder } from "@/utils/sidebar-reorder";
import { SidebarStatusWorkspaceList } from "@/components/sidebar/sidebar-status-list";
import type { SidebarWorkspaceGroup } from "@/components/sidebar/sidebar-labels";
import type { PrHint } from "@/git/use-pr-status-query";
import type { SidebarProjectIconTarget } from "@/utils/sidebar-project-row-model";
import { openExternalUrl } from "@/utils/open-external-url";
import { useHostBadges } from "@/hosts/use-host-badges";
import { PullRequestStateIcon } from "@/git/pull-request-state-icon";

const ThemedExternalLink = withUnistyles(ExternalLink);

const foregroundColorMapping = (theme: Theme) => ({
  color: theme.colors.foreground,
});

interface SidebarWorkspaceListProps {
  workspaceGroups: SidebarWorkspaceGroup[];
  snoozedWorkspaces: SidebarWorkspaceEntry[];
  /** What `useProjectIcons` is asked for, straight from the projection. See `SidebarProjection`. */
  projectIconTargets: SidebarProjectIconTarget[];
  /** Unfiltered icon targets across all projects, for drawers not narrowed by sidebar filters. */
  allProjectIconTargets?: SidebarProjectIconTarget[];
  pinnedGroups: PinnedSidebarGroups;
  projects: SidebarProjectEntry[];
  /** Unfiltered projects across hosts, for Scheduled/Archived drawers and host badges. */
  allProjects?: SidebarProjectEntry[];
  hasProjectsBeforeFilter: boolean;
  workspaceEntriesByKey: ReadonlyMap<string, SidebarWorkspaceEntry>;
  shortcutIndexByWorkspaceKey: Map<string, number>;
  onWorkspacePress?: () => void;
  /** Gesture ref for coordinating with parent gestures (e.g., sidebar close) */
  parentGestureRef?: MutableRefObject<GestureType | undefined>;
  dragGestureHostActive?: boolean;
}

export function PrBadge({ hint, style }: { hint: PrHint; style?: StyleProp<ViewStyle> }) {
  const { t } = useTranslation();
  const [isHovered, setIsHovered] = useState(false);

  const handlePressIn = useCallback((event: GestureResponderEvent) => {
    event.stopPropagation();
  }, []);

  const handlePress = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation();
      void openExternalUrl(hint.url);
    },
    [hint.url],
  );

  const handleHoverIn = useCallback(() => setIsHovered(true), []);
  const handleHoverOut = useCallback(() => setIsHovered(false), []);

  // Callers that place the badge in a list of icon+text rows pass that row's layout in, so the
  // icon and text land on the same rails as their neighbors instead of on the badge's tighter
  // inline spacing.
  const pressableStyle = useCallback(
    ({ pressed }: PressableStateCallbackType) => [
      prBadgeStyles.badge,
      style,
      pressed && prBadgeStyles.badgePressed,
    ],
    [style],
  );

  const textStyle = isHovered
    ? [prBadgeStyles.text, prBadgeStyles.textHovered]
    : prBadgeStyles.text;
  const presentation = getForgePresentation(normalizeForge(hint.forge));

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("workspace.git.pr.accessibility.pullRequest", {
        number: hint.number,
        context: presentation.changeRequestContext,
      })}
      hitSlop={4}
      onPressIn={handlePressIn}
      onPress={handlePress}
      onHoverIn={handleHoverIn}
      onHoverOut={handleHoverOut}
      style={pressableStyle}
    >
      {isHovered ? (
        <ThemedExternalLink size={12} uniProps={foregroundColorMapping} />
      ) : (
        <PullRequestStateIcon state={hint.state} size={12} />
      )}
      <Text style={textStyle} numberOfLines={1}>
        {hint.number}
      </Text>
    </Pressable>
  );
}

const prBadgeStyles = StyleSheet.create((theme) => ({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  badgePressed: {
    opacity: 0.82,
  },
  text: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.normal,
    lineHeight: 14,
    color: theme.colors.foregroundMuted,
  },
  textHovered: {
    color: theme.colors.foreground,
  },
}));

export function SidebarWorkspaceList({
  workspaceGroups,
  snoozedWorkspaces,
  projectIconTargets,
  allProjectIconTargets = projectIconTargets,
  pinnedGroups,
  projects,
  allProjects = projects,
  hasProjectsBeforeFilter,
  workspaceEntriesByKey,
  shortcutIndexByWorkspaceKey,
  onWorkspacePress,
  parentGestureRef,
  dragGestureHostActive,
}: SidebarWorkspaceListProps) {
  const hosts = useHosts();
  const showShortcutBadges = useShowShortcutBadges();
  // `shouldShowSidebarHostLabels` is the automatic "there is only one host so it says nothing",
  // and each host's own `badgeDisplay` decides name vs icon vs hidden.
  const hostBadgeByServerId = useHostBadges({
    enabled: shouldShowSidebarHostLabels(allProjects),
  });
  const serverIds = useMemo(() => hosts.map((host) => host.serverId), [hosts]);
  const supportsPinningByServerId = useHostFeatureMap(serverIds, "workspacePinning");
  const onToggleWorkspacePin = useSidebarWorkspacePinController();
  const getPinnedWorkspaceOrder = useSidebarOrderStore((state) => state.getPinnedWorkspaceOrder);
  const setPinnedWorkspaceOrder = useSidebarOrderStore((state) => state.setPinnedWorkspaceOrder);
  const handlePinnedWorkspaceReorder = useCallback(
    (reorderedWorkspaces: SidebarWorkspacePlacement[]) => {
      const reorderedWorkspaceKeys = reorderedWorkspaces.map((workspace) => workspace.workspaceKey);
      const currentOrder = getPinnedWorkspaceOrder();
      if (
        !hasVisibleOrderChanged({
          currentOrder,
          reorderedVisibleKeys: reorderedWorkspaceKeys,
        })
      ) {
        return;
      }

      // The drag already moved the rows into place.
      skipNextSidebarRowFlip();
      setPinnedWorkspaceOrder(
        mergeWithRemainder({
          currentOrder,
          reorderedVisibleKeys: reorderedWorkspaceKeys,
        }),
      );
    },
    [getPinnedWorkspaceOrder, setPinnedWorkspaceOrder],
  );
  // Rows are grouped by status, so each row carries its own project icon, keyed by
  // `projectViewKey`. The targets come from the projection that produced the rows, so the
  // question "what is on screen" is answered once.
  const projectIconByProjectViewKey = useProjectIcons({ projects: projectIconTargets });
  const pinnedWorkspaces = useMemo(
    () =>
      pinnedGroups.pinnedChats.flatMap((workspace) => {
        const entry = workspaceEntriesByKey.get(workspace.workspaceKey);
        return entry ? [entry] : [];
      }),
    [pinnedGroups.pinnedChats, workspaceEntriesByKey],
  );

  // A filter that matches nothing swaps the list's body and nothing above it. It used to replace
  // this whole subtree, which unmounted the header — and the header is where the display menu's
  // trigger lives, so filtering the last row away closed the menu you were filtering from.
  //
  // Background visibility can also hide the last project. Keep the header mounted
  // whenever a local filter empties an otherwise populated directory, so users can
  // reach the display menu to reveal their work again.
  const sidebarFilterEmpty = hasProjectsBeforeFilter && projects.length === 0;

  // Read here, inside the row flipper's parent, so archiving slides the row into this stack.
  const archived = useArchivedWorkspaces();
  const drawers = (
    <>
      <SidebarScheduled
        projects={allProjects}
        projectIconTargets={allProjectIconTargets}
        snoozedWorkspaces={snoozedWorkspaces}
        onWorkspacePress={onWorkspacePress}
      />
      <SidebarArchivedWorkspaces
        workspaces={archived.workspaces}
        hasMore={archived.hasMore}
        total={archived.total}
        loading={archived.loading}
        projects={allProjects}
        projectIconTargets={allProjectIconTargets}
        onWorkspacePress={onWorkspacePress}
        onEndVisibleChange={archived.setEndVisible}
      />
    </>
  );

  return (
    <SidebarRowFlipper>
      <SidebarStatusWorkspaceList
        groups={workspaceGroups}
        pinnedWorkspaces={pinnedWorkspaces}
        projectIconByProjectViewKey={projectIconByProjectViewKey}
        shortcutIndexByWorkspaceKey={shortcutIndexByWorkspaceKey}
        showShortcutBadges={showShortcutBadges}
        onWorkspacePress={onWorkspacePress}
        hostBadgeByServerId={hostBadgeByServerId}
        supportsPinningByServerId={supportsPinningByServerId}
        onToggleWorkspacePin={onToggleWorkspacePin}
        onPinnedWorkspaceReorder={handlePinnedWorkspaceReorder}
        drawers={drawers}
        sidebarFilterEmpty={sidebarFilterEmpty}
        parentGestureRef={parentGestureRef}
        dragGestureHostActive={dragGestureHostActive}
      />
    </SidebarRowFlipper>
  );
}
