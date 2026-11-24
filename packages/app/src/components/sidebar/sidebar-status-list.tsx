import { useWorkspaceRowPress } from "../../../modules/paseo-press-feedback";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
  type Ref,
} from "react";
import { useTranslation } from "react-i18next";
import { View, ScrollView } from "react-native";
import { router, usePathname } from "expo-router";
import { NestableScrollContainer } from "react-native-draggable-flatlist";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { GestureType } from "react-native-gesture-handler";
import { navigateToWorkspace } from "@/stores/navigation-active-workspace-store";
import { buildOpenProjectRoute } from "@/utils/host-routes";
import { useActiveWorkspaceSelection } from "@/stores/navigation-active-workspace-store";
import { type SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import type { StatusBucket } from "@/hooks/sidebar-status-view-model";
import type { SidebarWorkspaceGroup } from "@/components/sidebar/sidebar-labels";
import {
  SidebarFilterEmptyState,
  SidebarNoTasksEmptyState,
} from "@/components/sidebar/empty-states";
import type { HostBadgeModel } from "@/hosts/appearance";
import { isNative as platformIsNative } from "@/constants/platform";
import { useIsCompactFormFactor } from "@/constants/layout";
import { StyleSheet } from "react-native-unistyles";
import { density, densityIconProps } from "@/styles/density";
import type { SidebarSurfaceBackdrop } from "@/styles/surface-backdrop";
import { withUnistyles } from "react-native-unistyles";
import { CircleAlert, CircleCheck, CircleDot, CircleX } from "lucide-react-native";
import { SidebarToastClearance } from "@/components/sidebar/sidebar-toast-region";
import type { ShortcutKey } from "@/utils/format-shortcut";
import {
  SidebarWorkspaceRowFrame,
  SidebarWorkspaceRowContent,
  resolveTrailingActionVisibility,
  type SidebarWorkspaceTrailingPresentation,
  SidebarWorkspaceTrailingActionBase,
  SidebarWorkspaceTrailingActionOverlay,
  SidebarWorkspaceTrailingActionSlot,
  sidebarWorkspaceRowStyles,
} from "@/components/sidebar/sidebar-workspace-row-content";
import { useOpenKebabMenuVisibility } from "@/components/sidebar/use-open-kebab-menu-visibility";
import { getSidebarRowBackdrop } from "@/components/sidebar/sidebar-row-backdrop";
import { getStatusDotColor } from "@/utils/status-dot-color";
import { selectWorkspaceServiceSummary } from "@/components/sidebar/workspace-meta-row";
import { SidebarWorkspaceTrailingContent } from "@/components/sidebar/workspace-trailing";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import {
  SidebarWorkspaceContextMenu,
  SidebarWorkspaceMenu,
} from "@/components/sidebar/sidebar-workspace-menu";
import { SidebarSectionHeader } from "@/components/sidebar/sidebar-section-header";
import { SidebarStatusGroupHeader } from "@/components/sidebar/sidebar-status-group-header";
import { SidebarDrawerGroup, SidebarDrawers } from "@/components/sidebar/sidebar-drawer-group";
import { SidebarGroupToggleRow } from "@/components/sidebar/sidebar-group-toggle-row";
import {
  selectCollapsedSidebarGroupRows,
  selectSidebarGroupVisibility,
  shouldShowSidebarNoTasks,
} from "@/components/sidebar/sidebar-group-visibility";
import { useLimitedSidebarGroup } from "@/components/sidebar/use-limited-sidebar-group";
import {
  registerSidebarVisibleWorkspaceKeysReader,
  useIsSidebarSelectionMode,
  useIsWorkspaceBulkSelected,
  useSidebarSelectionStore,
  useWorkspaceSelectionPress,
} from "@/sidebar-selection";
import type { ToggleSidebarWorkspacePin } from "@/hooks/use-sidebar-workspace-pin";
import { DraggableList, type DraggableRenderItemInfo } from "@/components/draggable-list";
import type { DraggableListDragHandleProps } from "@/components/draggable-list.types";
import { useLongPressDragInteraction } from "@/components/sidebar/use-long-press-drag-interaction";
import Animated from "react-native-reanimated";
import { SidebarFlipRow } from "@/components/sidebar/sidebar-row-flipper";
import { useSidebarRowExitAnimation } from "@/components/sidebar/use-sidebar-row-exit-animation";
import { useSidebarWorkspaceMenuActions } from "@/components/sidebar/use-sidebar-workspace-menu-actions";
import type { WorkspaceSnoozeChangeRequestOption, WorkspaceSnoozeChoice } from "@/workspace/snooze";
import { hasVerticalStatusBar } from "@/utils/vertical-status-bar";

// Themed icon wrappers
const mutedGroupIconProps = densityIconProps("sm", (theme) => ({
  color: theme.colors.foregroundMuted,
}));
// One mapping per bucket, resolved through the status-dot producer so a group header and
// the rows under it cannot disagree about what "failed" looks like.
const needsInputGroupIconProps = densityIconProps("sm", (theme) => ({
  color: getStatusDotColor({ theme, bucket: "needs_input" }) ?? undefined,
}));
const failedGroupIconProps = densityIconProps("sm", (theme) => ({
  color: getStatusDotColor({ theme, bucket: "failed" }) ?? undefined,
}));
const attentionGroupIconProps = densityIconProps("sm", (theme) => ({
  color: getStatusDotColor({ theme, bucket: "attention" }) ?? undefined,
}));
const runningGroupIconProps = densityIconProps("sm", (theme) => ({
  color: getStatusDotColor({ theme, bucket: "running" }) ?? undefined,
}));

const ThemedCircleAlert = withUnistyles(CircleAlert);
const ThemedCircleCheck = withUnistyles(CircleCheck);
const ThemedCircleDot = withUnistyles(CircleDot);
const ThemedCircleX = withUnistyles(CircleX);
const EMPTY_SHORTCUT_INDEX = new Map<string, number>();

function statusWorkspaceKeyExtractor(workspace: SidebarWorkspaceEntry): string {
  return workspace.workspaceKey;
}

interface StatusWorkspaceListProps {
  groups: SidebarWorkspaceGroup[];
  pinnedWorkspaces: SidebarWorkspaceEntry[];
  projectIconByProjectViewKey: ReadonlyMap<string, string | null>;
  shortcutIndexByWorkspaceKey: Map<string, number>;
  showShortcutBadges: boolean;
  onWorkspacePress?: () => void;
  hostBadgeByServerId: ReadonlyMap<string, HostBadgeModel>;
  supportsPinningByServerId: ReadonlyMap<string, boolean>;
  onToggleWorkspacePin: ToggleSidebarWorkspacePin;
  onPinnedWorkspaceReorder: (workspaces: SidebarWorkspaceEntry[]) => void;
  /** Scheduled and Archived, pinned to the bottom of the sidebar under Working. */
  drawers?: ReactNode;
  /** Swaps the group list for the label filter's empty state. Never the header above it. */
  sidebarFilterEmpty?: boolean;
  parentGestureRef?: MutableRefObject<GestureType | undefined>;
  dragGestureHostActive?: boolean;
}

export function SidebarStatusWorkspaceList({
  groups,
  pinnedWorkspaces,
  projectIconByProjectViewKey,
  shortcutIndexByWorkspaceKey,
  showShortcutBadges,
  onWorkspacePress,
  hostBadgeByServerId,
  supportsPinningByServerId,
  onToggleWorkspacePin,
  onPinnedWorkspaceReorder,
  drawers,
  sidebarFilterEmpty = false,
  parentGestureRef,
  dragGestureHostActive,
}: StatusWorkspaceListProps) {
  const { t } = useTranslation();
  const activeWorkspaceSelection = useActiveWorkspaceSelection();
  const collapsedWorkspaceGroupKeys = useSidebarCollapsedSectionsStore(
    (state) => state.collapsedWorkspaceGroupKeys,
  );
  const pinnedCollapsed = useSidebarCollapsedSectionsStore((state) => state.collapsedPinned);
  // An open drawer grows into the empty room, so the empty state gives it back.
  const drawerExpanded = useSidebarCollapsedSectionsStore(
    (state) => state.scheduledExpanded || state.archivedExpanded,
  );
  const togglePinnedCollapsed = useSidebarCollapsedSectionsStore(
    (state) => state.togglePinnedCollapsed,
  );
  const [pinnedWorkspacesExpanded, setPinnedWorkspacesExpanded] = useState(false);
  const togglePinnedWorkspacesExpanded = useCallback(
    () => setPinnedWorkspacesExpanded((current) => !current),
    [],
  );
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<ReadonlySet<string>>(() => new Set());
  const toggleGroupWorkspacesExpanded = useCallback((groupKey: string) => {
    setExpandedGroupKeys((current) => {
      const next = new Set(current);
      if (!next.delete(groupKey)) next.add(groupKey);
      return next;
    });
  }, []);
  const isCompact = useIsCompactFormFactor();
  const pathname = usePathname();
  // A press on the list's blank space clears the selection by going home. Rows and controls are
  // deeper responders, so they claim their own presses first. Desktop only: on a phone a stray
  // tap would drop the open workspace.
  const handleBlankPress = useCallback(() => {
    if (pathname === buildOpenProjectRoute()) return;
    router.navigate(buildOpenProjectRoute());
  }, [pathname]);
  const {
    leadingItem: leadingPinnedWorkspace,
    visibleItems: visiblePinnedWorkspaces,
    canToggle: canTogglePinnedWorkspaces,
  } = useLimitedSidebarGroup({
    items: pinnedWorkspaces,
    selection: activeWorkspaceSelection,
    expanded: pinnedWorkspacesExpanded,
  });

  const visibleOrderInputRef = useRef({
    pinnedCollapsed,
    leadingPinnedWorkspace,
    visiblePinnedWorkspaces,
    groups,
    collapsedWorkspaceGroupKeys,
    expandedGroupKeys,
    activeWorkspaceSelection,
  });
  visibleOrderInputRef.current = {
    pinnedCollapsed,
    leadingPinnedWorkspace,
    visiblePinnedWorkspaces,
    groups,
    collapsedWorkspaceGroupKeys,
    expandedGroupKeys,
    activeWorkspaceSelection,
  };

  useEffect(() => {
    return registerSidebarVisibleWorkspaceKeysReader(() => {
      const current = visibleOrderInputRef.current;
      const keys: string[] = [];
      if (!current.pinnedCollapsed) {
        if (current.leadingPinnedWorkspace) {
          keys.push(current.leadingPinnedWorkspace.workspaceKey);
        }
        for (const item of current.visiblePinnedWorkspaces) {
          keys.push(item.workspaceKey);
        }
      }
      for (const group of current.groups) {
        if (current.collapsedWorkspaceGroupKeys.has(group.key) || group.rows.length === 0) {
          continue;
        }
        const { leadingItem, visibleItems } = selectSidebarGroupVisibility({
          items: group.rows,
          selection: current.activeWorkspaceSelection,
          expanded: current.expandedGroupKeys.has(group.key),
          policy: STATUS_GROUP_VISIBILITY,
        });
        if (leadingItem) keys.push(leadingItem.workspaceKey);
        for (const item of visibleItems) {
          keys.push(item.workspaceKey);
        }
      }
      return keys;
    });
  }, []);

  const statusShortcutIndex = showShortcutBadges
    ? shortcutIndexByWorkspaceKey
    : EMPTY_SHORTCUT_INDEX;
  const renderPinnedWorkspaceRow = useCallback(
    (
      workspace: SidebarWorkspaceEntry,
      input?: {
        drag?: () => void;
        isDragging?: boolean;
        dragHandleProps?: DraggableListDragHandleProps;
      },
    ) => (
      <StatusWorkspaceRow
        key={workspace.workspaceKey}
        workspace={workspace}
        {...buildStatusRowProjectPresentation({
          workspace,
          projectIconByProjectViewKey,
          hostBadgeByServerId,
        })}
        inStatusGroup={false}
        shortcutNumber={statusShortcutIndex.get(workspace.workspaceKey) ?? null}
        showShortcutBadge={showShortcutBadges}
        canPin={supportsPinningByServerId.get(workspace.serverId) === true}
        onToggleWorkspacePin={onToggleWorkspacePin}
        onWorkspacePress={onWorkspacePress}
        drag={input?.drag}
        isDragging={input?.isDragging}
        dragHandleProps={input?.dragHandleProps}
      />
    ),
    [
      hostBadgeByServerId,
      onToggleWorkspacePin,
      onWorkspacePress,
      projectIconByProjectViewKey,
      showShortcutBadges,
      statusShortcutIndex,
      supportsPinningByServerId,
    ],
  );
  const renderPinnedWorkspace = useCallback(
    ({
      item: workspace,
      drag,
      isActive,
      dragHandleProps,
    }: DraggableRenderItemInfo<SidebarWorkspaceEntry>) =>
      renderPinnedWorkspaceRow(workspace, {
        drag,
        isDragging: isActive,
        dragHandleProps,
      }),
    [renderPinnedWorkspaceRow],
  );
  // Working is a drawer at the bottom of the sidebar, above Scheduled and Archived. It's the last
  // group, see `SIDEBAR_STATUS_GROUP_ORDER`.
  const workingGroup = groups.find((group) => group.leading.bucket === "running");
  const topGroups = workingGroup ? groups.filter((group) => group !== workingGroup) : groups;
  const showNoTasks = shouldShowSidebarNoTasks({
    topGroupCount: topGroups.length,
    pinnedCount: pinnedWorkspaces.length,
    filterEmpty: sidebarFilterEmpty,
    drawerExpanded,
  });
  const rows = (
    <>
      {showNoTasks ? <SidebarNoTasksEmptyState /> : null}
      {pinnedWorkspaces.length > 0 ? (
        <View style={styles.pinnedSection} testID="sidebar-pinned-section">
          <SidebarFlipRow flipKey="pinned-header">
            <SidebarSectionHeader
              title={t("sidebar.pinned.title")}
              collapsed={pinnedCollapsed}
              onToggle={togglePinnedCollapsed}
              testID="sidebar-pinned-section-header"
            />
          </SidebarFlipRow>
          {pinnedCollapsed ? (
            selectCollapsedSidebarGroupRows(pinnedWorkspaces, activeWorkspaceSelection).map(
              (workspace) => renderPinnedWorkspaceRow(workspace),
            )
          ) : (
            <>
              {leadingPinnedWorkspace ? renderPinnedWorkspaceRow(leadingPinnedWorkspace) : null}
              <DraggableList
                testID="sidebar-pinned-list"
                data={visiblePinnedWorkspaces}
                keyExtractor={statusWorkspaceKeyExtractor}
                renderItem={renderPinnedWorkspace}
                onDragEnd={onPinnedWorkspaceReorder}
                scrollEnabled={false}
                useDragHandle
                nestable={platformIsNative}
                simultaneousGestureRef={parentGestureRef}
                gestureHostPresented={dragGestureHostActive}
              />
              {canTogglePinnedWorkspaces ? (
                <SidebarFlipRow flipKey="pinned-show-more">
                  <SidebarGroupToggleRow
                    expanded={pinnedWorkspacesExpanded}
                    onPress={togglePinnedWorkspacesExpanded}
                    testID="sidebar-pinned-show-more"
                  />
                </SidebarFlipRow>
              ) : null}
            </>
          )}
        </View>
      ) : null}
      {sidebarFilterEmpty ? (
        <SidebarFilterEmptyState />
      ) : (
        <StatusGroupList
          groups={topGroups}
          collapsedWorkspaceGroupKeys={collapsedWorkspaceGroupKeys}
          expandedGroupKeys={expandedGroupKeys}
          onToggleGroupWorkspacesExpanded={toggleGroupWorkspacesExpanded}
          projectIconByProjectViewKey={projectIconByProjectViewKey}
          shortcutIndex={statusShortcutIndex}
          showShortcutBadges={showShortcutBadges}
          onWorkspacePress={onWorkspacePress}
          hostBadgeByServerId={hostBadgeByServerId}
          supportsPinningByServerId={supportsPinningByServerId}
          onToggleWorkspacePin={onToggleWorkspacePin}
        />
      )}
      <SidebarToastClearance />
    </>
  );
  const content = isCompact ? (
    rows
  ) : (
    <View
      style={styles.blankPressTarget}
      onStartShouldSetResponder={claimBlankPress}
      onResponderRelease={handleBlankPress}
      testID="sidebar-blank-press-target"
    >
      {rows}
    </View>
  );

  return (
    <PinnedDrawersLayout
      drawers={
        <>
          {workingGroup && !sidebarFilterEmpty ? (
            <WorkingDrawer
              group={workingGroup}
              collapsed={collapsedWorkspaceGroupKeys.has(workingGroup.key)}
              projectIconByProjectViewKey={projectIconByProjectViewKey}
              shortcutIndex={statusShortcutIndex}
              showShortcutBadges={showShortcutBadges}
              onWorkspacePress={onWorkspacePress}
              hostBadgeByServerId={hostBadgeByServerId}
              supportsPinningByServerId={supportsPinningByServerId}
              onToggleWorkspacePin={onToggleWorkspacePin}
            />
          ) : null}
          {drawers}
        </>
      }
    >
      {content}
    </PinnedDrawersLayout>
  );
}

/**
 * The scrolling list with the drawers pinned over its bottom. Its end is padded by the drawers'
 * height so the last row scrolls clear of them. The height lives here, so a drawer opening or
 * Working gaining a row re-renders the padding and not the rows passed in as `children`.
 */
function PinnedDrawersLayout({ drawers, children }: { drawers: ReactNode; children: ReactNode }) {
  const [drawersHeight, setDrawersHeight] = useState(0);
  const listContentStyle = useMemo(
    () => [styles.listContent, { paddingBottom: drawersHeight }],
    [drawersHeight],
  );
  return (
    <View style={styles.container}>
      {platformIsNative ? (
        <NestableScrollContainer
          style={styles.list}
          contentContainerStyle={listContentStyle}
          showsVerticalScrollIndicator={false}
          testID="sidebar-status-list-scroll"
        >
          {children}
        </NestableScrollContainer>
      ) : (
        <ScrollView
          style={styles.list}
          contentContainerStyle={listContentStyle}
          showsVerticalScrollIndicator={false}
          testID="sidebar-status-list-scroll"
        >
          {children}
        </ScrollView>
      )}
      <SidebarDrawers onHeightChange={setDrawersHeight}>{drawers}</SidebarDrawers>
    </View>
  );
}

/**
 * The Working group, as a drawer at the bottom of the sidebar like Scheduled and Archived. It
 * starts open, keeps the full live rows, and stays open while you open one of the others.
 */
function WorkingDrawer({
  group,
  collapsed,
  projectIconByProjectViewKey,
  shortcutIndex,
  showShortcutBadges,
  onWorkspacePress,
  hostBadgeByServerId,
  supportsPinningByServerId,
  onToggleWorkspacePin,
}: {
  group: SidebarWorkspaceGroup;
  collapsed: boolean;
  projectIconByProjectViewKey: ReadonlyMap<string, string | null>;
  shortcutIndex: Map<string, number>;
  showShortcutBadges: boolean;
  onWorkspacePress?: () => void;
  hostBadgeByServerId: ReadonlyMap<string, HostBadgeModel>;
  supportsPinningByServerId: ReadonlyMap<string, boolean>;
  onToggleWorkspacePin: ToggleSidebarWorkspacePin;
}) {
  const toggleWorkspaceGroupCollapsed = useSidebarCollapsedSectionsStore(
    (state) => state.toggleWorkspaceGroupCollapsed,
  );
  const handleToggle = useCallback(() => {
    toggleWorkspaceGroupCollapsed(group.key);
  }, [group.key, toggleWorkspaceGroupCollapsed]);
  const icon = useMemo(() => <StatusGroupIcon bucket="running" />, []);
  const activeWorkspaceSelection = useActiveWorkspaceSelection();
  const renderRow = useCallback(
    (workspace: SidebarWorkspaceEntry) => (
      <StatusWorkspaceRow
        key={workspace.workspaceKey}
        workspace={workspace}
        {...buildStatusRowProjectPresentation({
          workspace,
          projectIconByProjectViewKey,
          hostBadgeByServerId,
        })}
        shortcutNumber={shortcutIndex.get(workspace.workspaceKey) ?? null}
        showShortcutBadge={showShortcutBadges}
        canPin={supportsPinningByServerId.get(workspace.serverId) === true}
        onToggleWorkspacePin={onToggleWorkspacePin}
        onWorkspacePress={onWorkspacePress}
      />
    ),
    [
      hostBadgeByServerId,
      onToggleWorkspacePin,
      onWorkspacePress,
      projectIconByProjectViewKey,
      shortcutIndex,
      showShortcutBadges,
      supportsPinningByServerId,
    ],
  );
  // Collapsed, Working still lists the workspace you are on, like the groups above it.
  const selectedWorkspace = collapsed
    ? selectCollapsedSidebarGroupRows(group.rows, activeWorkspaceSelection)[0]
    : undefined;
  const collapsedChildren = useMemo(
    () =>
      selectedWorkspace ? (
        <View testID={`sidebar-status-group-collapsed-rows-${group.key}`}>
          {renderRow(selectedWorkspace)}
        </View>
      ) : null,
    [group.key, renderRow, selectedWorkspace],
  );

  return (
    <SidebarDrawerGroup
      label={group.label}
      icon={icon}
      count={String(group.rows.length)}
      expanded={!collapsed}
      onToggle={handleToggle}
      exclusive={false}
      rowCount={group.rows.length}
      name={group.key}
      collapsedChildren={collapsedChildren}
    >
      <View testID={`sidebar-status-group-rows-${group.key}`}>{group.rows.map(renderRow)}</View>
    </SidebarDrawerGroup>
  );
}

function StatusGroupList({
  groups,
  collapsedWorkspaceGroupKeys,
  expandedGroupKeys,
  onToggleGroupWorkspacesExpanded,
  projectIconByProjectViewKey,
  shortcutIndex,
  showShortcutBadges,
  onWorkspacePress,
  hostBadgeByServerId,
  supportsPinningByServerId,
  onToggleWorkspacePin,
}: {
  groups: SidebarWorkspaceGroup[];
  collapsedWorkspaceGroupKeys: ReadonlySet<string>;
  expandedGroupKeys: ReadonlySet<string>;
  onToggleGroupWorkspacesExpanded: (groupKey: string) => void;
  projectIconByProjectViewKey: ReadonlyMap<string, string | null>;
  shortcutIndex: Map<string, number>;
  showShortcutBadges: boolean;
  onWorkspacePress?: () => void;
  hostBadgeByServerId: ReadonlyMap<string, HostBadgeModel>;
  supportsPinningByServerId: ReadonlyMap<string, boolean>;
  onToggleWorkspacePin: ToggleSidebarWorkspacePin;
}) {
  return (
    <>
      {groups.map((group) => (
        <StatusGroupRows
          key={group.key}
          group={group}
          collapsed={collapsedWorkspaceGroupKeys.has(group.key)}
          workspacesExpanded={expandedGroupKeys.has(group.key)}
          onToggleWorkspacesExpanded={onToggleGroupWorkspacesExpanded}
          projectIconByProjectViewKey={projectIconByProjectViewKey}
          shortcutIndex={shortcutIndex}
          showShortcutBadges={showShortcutBadges}
          onWorkspacePress={onWorkspacePress}
          hostBadgeByServerId={hostBadgeByServerId}
          supportsPinningByServerId={supportsPinningByServerId}
          onToggleWorkspacePin={onToggleWorkspacePin}
        />
      ))}
    </>
  );
}

const STATUS_GROUP_VISIBILITY = {
  kind: "workspaces" as const,
  getStatusBucket: (workspace: SidebarWorkspaceEntry) => workspace.statusBucket,
};

function StatusGroupRows({
  group,
  collapsed,
  workspacesExpanded,
  onToggleWorkspacesExpanded,
  projectIconByProjectViewKey,
  shortcutIndex,
  showShortcutBadges,
  onWorkspacePress,
  hostBadgeByServerId,
  supportsPinningByServerId,
  onToggleWorkspacePin,
}: {
  group: SidebarWorkspaceGroup;
  collapsed: boolean;
  workspacesExpanded: boolean;
  onToggleWorkspacesExpanded: (groupKey: string) => void;
  projectIconByProjectViewKey: ReadonlyMap<string, string | null>;
  shortcutIndex: Map<string, number>;
  showShortcutBadges: boolean;
  onWorkspacePress?: () => void;
  hostBadgeByServerId: ReadonlyMap<string, HostBadgeModel>;
  supportsPinningByServerId: ReadonlyMap<string, boolean>;
  onToggleWorkspacePin: ToggleSidebarWorkspacePin;
}) {
  const activeWorkspaceSelection = useActiveWorkspaceSelection();
  const toggleWorkspacesExpanded = useCallback(
    () => onToggleWorkspacesExpanded(group.key),
    [group.key, onToggleWorkspacesExpanded],
  );
  const {
    leadingItem: leadingWorkspace,
    visibleItems: visibleWorkspaces,
    canToggle: canToggleWorkspaces,
  } = useLimitedSidebarGroup({
    items: group.rows,
    selection: activeWorkspaceSelection,
    expanded: workspacesExpanded,
    policy: STATUS_GROUP_VISIBILITY,
  });

  function renderWorkspaceRow(workspace: SidebarWorkspaceEntry) {
    return (
      <StatusWorkspaceRow
        key={workspace.workspaceKey}
        workspace={workspace}
        {...buildStatusRowProjectPresentation({
          workspace,
          projectIconByProjectViewKey,
          hostBadgeByServerId,
        })}
        shortcutNumber={shortcutIndex.get(workspace.workspaceKey) ?? null}
        showShortcutBadge={showShortcutBadges}
        canPin={supportsPinningByServerId.get(workspace.serverId) === true}
        onToggleWorkspacePin={onToggleWorkspacePin}
        onWorkspacePress={onWorkspacePress}
      />
    );
  }
  const expandedRows = leadingWorkspace
    ? [leadingWorkspace, ...visibleWorkspaces]
    : visibleWorkspaces;
  const rows = collapsed
    ? selectCollapsedSidebarGroupRows(group.rows, activeWorkspaceSelection)
    : expandedRows;

  return (
    <View style={rows.length > 0 ? styles.statusGroupBlockExpanded : undefined}>
      <SidebarFlipRow flipKey={`group:${group.key}`}>
        <StatusGroupHeader group={group} collapsed={collapsed} />
      </SidebarFlipRow>
      {rows.length > 0 ? (
        <View
          style={styles.statusWorkspaceListContainer}
          testID={`sidebar-status-group-rows-${group.key}`}
        >
          {rows.map(renderWorkspaceRow)}
          {!collapsed && canToggleWorkspaces ? (
            <SidebarFlipRow flipKey={`show-more:${group.key}`}>
              <SidebarGroupToggleRow
                expanded={workspacesExpanded}
                onPress={toggleWorkspacesExpanded}
                indented
                testID={`sidebar-status-group-show-more-${group.key}`}
              />
            </SidebarFlipRow>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

interface StatusRowProjectPresentation {
  hostBadge: HostBadgeModel | null;
  projectName: string;
  projectIconDataUri: string | null;
}

function buildStatusRowProjectPresentation({
  workspace,
  projectIconByProjectViewKey,
  hostBadgeByServerId,
}: {
  workspace: SidebarWorkspaceEntry;
  projectIconByProjectViewKey: ReadonlyMap<string, string | null>;
  hostBadgeByServerId: ReadonlyMap<string, HostBadgeModel>;
}): StatusRowProjectPresentation {
  return {
    hostBadge: hostBadgeByServerId.get(workspace.serverId) ?? null,
    projectName: workspace.projectName,
    projectIconDataUri: projectIconByProjectViewKey.get(workspace.projectViewKey) ?? null,
  };
}

function StatusGroupHeader({
  group,
  collapsed,
}: {
  group: SidebarWorkspaceGroup;
  collapsed: boolean;
}) {
  const toggleWorkspaceGroupCollapsed = useSidebarCollapsedSectionsStore(
    (state) => state.toggleWorkspaceGroupCollapsed,
  );
  const handleToggle = useCallback(() => {
    toggleWorkspaceGroupCollapsed(group.key);
  }, [group.key, toggleWorkspaceGroupCollapsed]);
  const bucket = group.leading.bucket;
  const icon = useMemo(() => <StatusGroupIcon bucket={bucket} />, [bucket]);

  return (
    <SidebarStatusGroupHeader
      label={group.label}
      icon={icon}
      count={String(group.rows.length)}
      collapsed={collapsed}
      onToggle={handleToggle}
      testID={`sidebar-status-group-${group.key}`}
    />
  );
}

function StatusGroupIcon({ bucket }: { bucket: StatusBucket }) {
  switch (bucket) {
    case "needs_input":
      return <ThemedCircleAlert uniProps={needsInputGroupIconProps} />;
    case "failed":
      return <ThemedCircleX uniProps={failedGroupIconProps} />;
    case "attention":
      return <ThemedCircleCheck uniProps={attentionGroupIconProps} />;
    case "running":
      return <ThemedCircleDot uniProps={runningGroupIconProps} />;
    case "done":
      return <ThemedCircleCheck uniProps={mutedGroupIconProps} />;
  }
}

const StatusWorkspaceRow = memo(function StatusWorkspaceRow({
  workspace,
  hostBadge,
  projectName,
  projectIconDataUri,
  shortcutNumber,
  showShortcutBadge,
  canPin,
  onToggleWorkspacePin,
  reserveIdleStatusIndicatorSpace = true,
  inStatusGroup = true,
  drag,
  isDragging = false,
  dragHandleProps,
}: {
  workspace: SidebarWorkspaceEntry;
  hostBadge: HostBadgeModel | null;
  projectName: string;
  projectIconDataUri: string | null;
  shortcutNumber: number | null;
  showShortcutBadge: boolean;
  canPin: boolean;
  onToggleWorkspacePin: ToggleSidebarWorkspacePin;
  reserveIdleStatusIndicatorSpace?: boolean;
  /**
   * Whether the row sits under a status header, which is what it indents from. Pinned rows
   * are a flat list under their own header and sit flush.
   */
  inStatusGroup?: boolean;
  onWorkspacePress?: () => void;
  drag?: () => void;
  isDragging?: boolean;
  dragHandleProps?: DraggableListDragHandleProps;
}) {
  const activeWorkspaceSelection = useActiveWorkspaceSelection();
  const selected =
    activeWorkspaceSelection?.serverId === workspace.serverId &&
    activeWorkspaceSelection?.workspaceId === workspace.workspaceId;

  const handlePress = useCallback(() => {
    if (!workspace.serverId) return;
    navigateToWorkspace({ serverId: workspace.serverId, workspaceId: workspace.workspaceId });
  }, [workspace.serverId, workspace.workspaceId]);

  return (
    <StatusWorkspaceRowWithMenu
      workspace={workspace}
      hostBadge={hostBadge}
      projectName={projectName}
      projectIconDataUri={projectIconDataUri}
      selected={selected}
      shortcutNumber={shortcutNumber}
      showShortcutBadge={showShortcutBadge}
      canPin={canPin}
      onToggleWorkspacePin={onToggleWorkspacePin}
      reserveIdleStatusIndicatorSpace={reserveIdleStatusIndicatorSpace}
      inStatusGroup={inStatusGroup}
      onPress={handlePress}
      drag={drag}
      isDragging={isDragging}
      dragHandleProps={dragHandleProps}
    />
  );
});

function StatusWorkspaceRowWithMenu({
  workspace,
  hostBadge,
  projectName,
  projectIconDataUri,
  selected,
  shortcutNumber,
  showShortcutBadge,
  canPin,
  onToggleWorkspacePin,
  reserveIdleStatusIndicatorSpace = true,
  inStatusGroup = true,
  onPress,
  drag,
  isDragging = false,
  dragHandleProps,
}: {
  workspace: SidebarWorkspaceEntry;
  hostBadge: HostBadgeModel | null;
  projectName: string;
  projectIconDataUri: string | null;
  selected: boolean;
  shortcutNumber: number | null;
  showShortcutBadge: boolean;
  canPin: boolean;
  onToggleWorkspacePin: ToggleSidebarWorkspacePin;
  reserveIdleStatusIndicatorSpace?: boolean;
  /**
   * Whether the row sits under a status header, which is what it indents from. Pinned rows
   * are a flat list under their own header and sit flush.
   */
  inStatusGroup?: boolean;
  onPress: () => void;
  drag?: () => void;
  isDragging?: boolean;
  dragHandleProps?: DraggableListDragHandleProps;
}) {
  const exitAnimation = useSidebarRowExitAnimation(workspace.workspaceKey);
  const { actions, isArchiving, renameModal, titleEditor } = useSidebarWorkspaceMenuActions({
    workspace,
    selected,
    canCopyBranchName: workspace.projectKind === "git",
    onToggleWorkspacePin: canPin ? onToggleWorkspacePin : undefined,
  });

  const handleSelectWorkspace = useCallback(() => {
    useSidebarSelectionStore.getState().enter(workspace.workspaceKey);
  }, [workspace.workspaceKey]);

  return (
    <Animated.View style={exitAnimation.style} onLayout={exitAnimation.onLayout}>
      <SidebarFlipRow flipKey={`workspace:${workspace.workspaceKey}`}>
        <StatusWorkspaceRowInner
          workspace={workspace}
          hostBadge={hostBadge}
          projectName={projectName}
          projectIconDataUri={projectIconDataUri}
          selected={selected}
          shortcutNumber={shortcutNumber}
          showShortcutBadge={showShortcutBadge}
          onPress={onPress}
          isArchiving={isArchiving}
          archiveLabel={actions.archiveLabel}
          archiveStatus={actions.archiveStatus}
          archivePendingLabel={actions.archivePendingLabel}
          onSelectWorkspace={handleSelectWorkspace}
          onArchive={actions.onArchive}
          onDelete={actions.onDelete}
          onCopyBranchName={actions.onCopyBranchName}
          onCopyPath={actions.onCopyPath}
          onRename={actions.onRename}
          titleEditor={titleEditor}
          onMarkAsRead={actions.onMarkAsRead}
          onMarkAsUnread={actions.onMarkAsUnread}
          archiveShortcutKeys={actions.archiveShortcutKeys}
          isPinned={actions.isPinned}
          onTogglePin={actions.onTogglePin}
          onSnooze={actions.onSnooze}
          snoozeChangeRequest={actions.snoozeChangeRequest}
          reserveIdleStatusIndicatorSpace={reserveIdleStatusIndicatorSpace}
          inStatusGroup={inStatusGroup}
          drag={drag}
          isDragging={isDragging}
          dragHandleProps={dragHandleProps}
        />
      </SidebarFlipRow>
      {renameModal}
    </Animated.View>
  );
}

interface StatusWorkspaceRowInnerProps {
  workspace: SidebarWorkspaceEntry;
  hostBadge: HostBadgeModel | null;
  projectName: string;
  projectIconDataUri: string | null;
  selected: boolean;
  shortcutNumber: number | null;
  showShortcutBadge: boolean;
  onPress: () => void;
  isArchiving: boolean;
  archiveLabel?: string;
  archiveStatus?: "idle" | "pending" | "success";
  archivePendingLabel?: string;
  onSelectWorkspace?: () => void;
  onArchive?: () => void;
  onDelete?: () => void;
  onCopyBranchName?: () => void;
  onCopyPath?: () => void;
  onRename?: () => void;
  /** Present while the row is renamed in place: the row stops pressing, dragging and hovering. */
  titleEditor?: ReactNode;
  onMarkAsRead?: () => void;
  onMarkAsUnread?: () => void;
  archiveShortcutKeys?: ShortcutKey[][] | null;
  isPinned?: boolean;
  onTogglePin?: () => void;
  onSnooze?: (choice: WorkspaceSnoozeChoice) => void;
  snoozeChangeRequest?: WorkspaceSnoozeChangeRequestOption | null;
  reserveIdleStatusIndicatorSpace?: boolean;
  /** Pinned rows are flat under their own header; status-group rows indent from theirs. */
  inStatusGroup?: boolean;
  drag?: () => void;
  isDragging?: boolean;
  dragHandleProps?: DraggableListDragHandleProps;
}

function StatusWorkspaceRowInner(props: StatusWorkspaceRowInnerProps) {
  if (props.drag) {
    return <DraggableStatusWorkspaceRowInner {...props} drag={props.drag} />;
  }
  return <StatusWorkspaceRowInnerContent {...props} />;
}

function DraggableStatusWorkspaceRowInner(
  props: StatusWorkspaceRowInnerProps & { drag: () => void },
) {
  const dragInteraction = useLongPressDragInteraction({
    drag: props.drag,
    menuController: null,
  });
  return <StatusWorkspaceRowInnerContent {...props} dragInteraction={dragInteraction} />;
}

function StatusWorkspaceRowInnerContent({
  workspace,
  hostBadge,
  projectName,
  projectIconDataUri,
  selected,
  shortcutNumber,
  showShortcutBadge,
  onPress,
  isArchiving,
  archiveLabel,
  archiveStatus = "idle",
  archivePendingLabel,
  onSelectWorkspace,
  onArchive,
  onDelete,
  onCopyBranchName,
  onCopyPath,
  onRename,
  titleEditor = null,
  onMarkAsRead,
  onMarkAsUnread,
  archiveShortcutKeys,
  isPinned,
  onTogglePin,
  onSnooze,
  snoozeChangeRequest,
  reserveIdleStatusIndicatorSpace = true,
  inStatusGroup = true,
  isDragging = false,
  dragHandleProps,
  dragInteraction,
}: StatusWorkspaceRowInnerProps & {
  dragInteraction?: ReturnType<typeof useLongPressDragInteraction>;
}) {
  const isCompact = useIsCompactFormFactor();
  const isTouchPlatform = platformIsNative || isCompact;
  // A right inset means a vertical status bar, as on the iPhone Duo's front screen.
  const besideVerticalBar = hasVerticalStatusBar(useSafeAreaInsets());
  const [isHighlighted, setIsHighlighted] = useState(false);
  const isSelectionMode = useIsSidebarSelectionMode();
  const isBulkSelected = useIsWorkspaceBulkSelected(workspace.workspaceKey);
  const {
    role: _dragRole,
    tabIndex: _dragTabIndex,
    "aria-roledescription": _dragRoleDescription,
    ...dragAttributes
  } = dragHandleProps?.attributes ?? {};

  const isDesktop = !isTouchPlatform;
  const serviceSummary = isDesktop ? selectWorkspaceServiceSummary(workspace.scripts) : null;

  const rowSelected = isSelectionMode ? isBulkSelected : selected;
  const accessibilityState = useMemo(
    () => (isSelectionMode ? { checked: isBulkSelected } : { selected }),
    [isSelectionMode, isBulkSelected, selected],
  );
  const isEditingTitle = titleEditor !== null;
  const disableDrag = isEditingTitle || isSelectionMode;
  const didLongPressRef = dragInteraction?.didLongPressRef;
  const startDragPress = dragInteraction?.handlePressIn;
  const moveDragPress = dragInteraction?.handleTouchMove;
  const endDragPress = dragInteraction?.handlePressOut;
  const { onPress: handleNavigatePress, feedback } = useWorkspaceRowPress({
    didLongPressRef,
    onPress,
    selected,
  });

  const { onPress: handleRowPress, onPressIn: handleRowPressIn } = useWorkspaceSelectionPress({
    workspaceKey: workspace.workspaceKey,
    onNavigate: handleNavigatePress,
    onPressIn: startDragPress,
  });

  return (
    <SidebarWorkspaceRowFrame
      workspace={workspace}
      isDragging={isDragging}
      isEditingTitle={isEditingTitle}
      isSelectionMode={isSelectionMode}
    >
      {({ isHovered, contextMenuOpen, onContextMenuOpenChange, hoverHandlers }) => {
        const showShortcut = showShortcutBadge && shortcutNumber !== null;
        const {
          trailingPresentation,
          showKebab: showKebabInSlot,
          showArchiveButton,
          showScrim,
          renderSlot,
          reserveSlotWidth,
        } = resolveTrailingActionVisibility({
          workspace,
          hasArchiveAction: Boolean(onArchive),
          isHovered,
          isTouchPlatform,
          showShortcut,
          isSelectionMode,
        });
        const workspaceRowStyle = getStatusWorkspaceRowStyle({
          selected: rowSelected,
          isHovered,
          inStatusGroup,
          isDragging,
          besideVerticalBar,
        });
        const backdrop = getSidebarRowBackdrop({
          isDragging,
          isHighlighted,
          selected: rowSelected,
          isHovered,
        });
        return (
          <View
            {...dragAttributes}
            {...(disableDrag ? null : dragHandleProps?.listeners)}
            ref={dragHandleProps?.setActivatorNodeRef as unknown as Ref<View>}
            style={styles.workspaceRowContainer}
            {...hoverHandlers}
          >
            <SidebarWorkspaceContextMenu
              contextMenuOpen={contextMenuOpen}
              onContextMenuOpenChange={onContextMenuOpenChange}
              workspace={workspace}
              leadingProjectName={projectName}
              hostBadgeLabel={hostBadge?.label}
              serviceSummary={serviceSummary}
              workspaceKey={workspace.workspaceKey}
              onCopyPath={onCopyPath}
              onCopyBranchName={onCopyBranchName}
              onRename={onRename}
              onMarkAsRead={onMarkAsRead}
              onMarkAsUnread={onMarkAsUnread}
              onSelectWorkspace={onSelectWorkspace}
              onArchive={onArchive}
              onDelete={onDelete}
              archiveLabel={archiveLabel}
              archiveStatus={archiveStatus}
              archivePendingLabel={archivePendingLabel}
              archiveShortcutKeys={archiveShortcutKeys}
              isPinned={isPinned}
              onTogglePin={onTogglePin}
              onSnooze={onSnooze}
              snoozeChangeRequest={snoozeChangeRequest}
              openInFileManagerPath={workspace.workspaceDirectory}
              disabled={isArchiving}
              enabled={!isEditingTitle && !isSelectionMode}
              aria-selected={isSelectionMode ? undefined : selected}
              aria-checked={isSelectionMode ? isBulkSelected : undefined}
              accessibilityRole={isSelectionMode ? "checkbox" : "button"}
              accessibilityState={accessibilityState}
              style={workspaceRowStyle}
              highlightStyle={isEditingTitle ? undefined : readWorkspaceRowPressedStyle}
              onHighlightChange={setIsHighlighted}
              onPressIn={isEditingTitle ? undefined : handleRowPressIn}
              onTouchMove={disableDrag ? undefined : moveDragPress}
              onPressOut={disableDrag ? undefined : endDragPress}
              onPress={isEditingTitle ? undefined : handleRowPress}
              testID={`sidebar-workspace-row-${workspace.workspaceKey}`}
            >
              <SidebarWorkspaceRowContent
                workspace={workspace}
                hostBadge={hostBadge}
                leadingProjectName={projectName}
                leadingProjectIconDataUri={projectIconDataUri}
                serviceSummary={serviceSummary}
                backdrop={backdrop}
                isHovered={isHovered}
                isLoading={isArchiving}
                isSelectionMode={isSelectionMode}
                isBulkSelected={isBulkSelected}
                shortcutNumber={shortcutNumber}
                showShortcutBadge={showShortcutBadge}
                reserveIdleStatusIndicatorSpace={reserveIdleStatusIndicatorSpace}
                titleEditor={titleEditor}
                trailingCentered={isTouchPlatform}
              >
                {renderSlot ? (
                  <StatusWorkspaceActionSlot
                    workspace={workspace}
                    backdrop={backdrop}
                    trailingPresentation={trailingPresentation}
                    showKebab={showKebabInSlot}
                    showArchiveButton={showArchiveButton}
                    showScrim={showScrim}
                    reserveSlotWidth={reserveSlotWidth}
                    isPinned={isPinned}
                    onTogglePin={onTogglePin}
                    onSnooze={onSnooze}
                    snoozeChangeRequest={snoozeChangeRequest}
                    onCopyPath={onCopyPath}
                    onCopyBranchName={onCopyBranchName}
                    onRename={onRename}
                    onMarkAsRead={onMarkAsRead}
                    onMarkAsUnread={onMarkAsUnread}
                    onSelectWorkspace={onSelectWorkspace}
                    onArchive={onArchive}
                    onDelete={onDelete}
                    archiveLabel={archiveLabel}
                    archiveStatus={archiveStatus}
                    archivePendingLabel={archivePendingLabel}
                    archiveShortcutKeys={archiveShortcutKeys}
                  />
                ) : null}
              </SidebarWorkspaceRowContent>
              {feedback}
            </SidebarWorkspaceContextMenu>
          </View>
        );
      }}
    </SidebarWorkspaceRowFrame>
  );
}

function StatusWorkspaceActionSlot({
  workspace,
  backdrop,
  trailingPresentation,
  showKebab,
  showArchiveButton,
  showScrim,
  reserveSlotWidth,
  isPinned,
  onTogglePin,
  onSnooze,
  snoozeChangeRequest,
  onCopyPath,
  onCopyBranchName,
  onRename,
  onMarkAsRead,
  onMarkAsUnread,
  onSelectWorkspace,
  onArchive,
  onDelete,
  archiveLabel,
  archiveStatus,
  archivePendingLabel,
  archiveShortcutKeys,
}: {
  workspace: SidebarWorkspaceEntry;
  backdrop: SidebarSurfaceBackdrop;
  trailingPresentation: SidebarWorkspaceTrailingPresentation;
  showKebab: boolean;
  showArchiveButton: boolean;
  showScrim: boolean;
  reserveSlotWidth: boolean;
  isPinned?: boolean;
  onTogglePin?: () => void;
  onSnooze?: (choice: WorkspaceSnoozeChoice) => void;
  snoozeChangeRequest?: WorkspaceSnoozeChangeRequestOption | null;
  onCopyPath?: () => void;
  onCopyBranchName?: () => void;
  onRename?: () => void;
  onMarkAsRead?: () => void;
  onMarkAsUnread?: () => void;
  onSelectWorkspace?: () => void;
  onArchive?: () => void;
  onDelete?: () => void;
  archiveLabel?: string;
  archiveStatus?: "idle" | "pending" | "success";
  archivePendingLabel?: string;
  archiveShortcutKeys?: ShortcutKey[][] | null;
}) {
  const kebab = useOpenKebabMenuVisibility(showKebab);
  return (
    <SidebarWorkspaceTrailingActionSlot reserveWidth={reserveSlotWidth}>
      <SidebarWorkspaceTrailingActionBase presentation={trailingPresentation}>
        <SidebarWorkspaceTrailingContent workspace={workspace} />
      </SidebarWorkspaceTrailingActionBase>
      <SidebarWorkspaceTrailingActionOverlay
        visible={kebab.showKebab}
        scrimBackdrop={showScrim ? backdrop : undefined}
        workspaceKey={workspace.workspaceKey}
        onArchiveButtonPress={showArchiveButton ? onArchive : undefined}
      >
        {kebab.showKebab && onArchive ? (
          <SidebarWorkspaceMenu
            {...kebab.menuProps}
            workspaceKey={workspace.workspaceKey}
            serverId={workspace.serverId}
            workspaceId={workspace.workspaceId}
            workspaceLabels={workspace.labels}
            onCopyPath={onCopyPath}
            onCopyBranchName={onCopyBranchName}
            onRename={onRename}
            onMarkAsRead={onMarkAsRead}
            onMarkAsUnread={onMarkAsUnread}
            onSelectWorkspace={onSelectWorkspace}
            onArchive={onArchive}
            onDelete={onDelete}
            archiveLabel={archiveLabel}
            archiveStatus={archiveStatus}
            archivePendingLabel={archivePendingLabel}
            archiveShortcutKeys={archiveShortcutKeys}
            isPinned={isPinned}
            onTogglePin={onTogglePin}
            onSnooze={onSnooze}
            snoozeChangeRequest={snoozeChangeRequest}
          />
        ) : null}
      </SidebarWorkspaceTrailingActionOverlay>
    </SidebarWorkspaceTrailingActionSlot>
  );
}

function getStatusWorkspaceRowStyle({
  selected,
  isHovered,
  inStatusGroup,
  isDragging,
  besideVerticalBar,
}: {
  selected: boolean;
  isHovered: boolean;
  inStatusGroup: boolean;
  isDragging: boolean;
  besideVerticalBar: boolean;
}) {
  return [
    styles.workspaceRow,
    inStatusGroup && sidebarWorkspaceRowStyles.rowIndented,
    besideVerticalBar && styles.workspaceRowPastVerticalBar,
    besideVerticalBar && inStatusGroup && styles.workspaceRowIndentedPastVerticalBar,
    isHovered && styles.workspaceRowHovered,
    selected && styles.sidebarRowSelected,
    isDragging && styles.workspaceRowDragging,
  ];
}

// Read at press time: the sidebar outlives appearance changes, so a row may not have rendered
// since the theme changed.
function readWorkspaceRowPressedStyle() {
  return styles.workspaceRowPressed;
}

function claimBlankPress() {
  return true;
}

const styles = StyleSheet.create((theme) => ({
  container: {
    flex: 1,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: theme.spacing[2],
    // Keep status mode's Pinned/Workspaces boundary identical to project mode.
    paddingTop: 2,
    // Fills a short list, so the blank space above the drawers is part of it.
    flexGrow: 1,
  },
  // Fills the content container, so the blank space is part of it.
  blankPressTarget: {
    flexGrow: 1,
  },
  pinnedSection: {
    marginBottom: theme.spacing[1],
  },
  // Matches `projectBlockExpanded` in sidebar-workspace-list.tsx. See the note there.
  statusGroupBlockExpanded: {
    paddingBottom: theme.spacing[1],
  },
  statusWorkspaceListContainer: {},
  workspaceRowContainer: {
    position: "relative",
  },
  workspaceRow: {
    minHeight: density.tightRowHeight,
    marginBottom: theme.spacing[0.5],
    paddingVertical: theme.spacing[1],
    paddingLeft: theme.spacing[2],
    paddingRight: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
    flexDirection: "column",
    alignItems: "stretch",
    justifyContent: "flex-start",
    gap: 0,
    userSelect: "none",
  },
  workspaceRowHovered: {
    backgroundColor: theme.colors.surfaceSidebarHover,
  },
  workspaceRowPressed: {
    backgroundColor: theme.colors.surface2,
  },
  workspaceRowDragging: {
    backgroundColor: theme.colors.surface2,
    borderWidth: 1,
    borderColor: theme.colors.border,
    transform: [{ scale: 1.02 }],
    zIndex: 3,
    ...theme.shadow.md,
  },
  // Beside a vertical status bar the highlight reaches to 2pt from each screen edge. The padding
  // grows by the same amount, so the row's content stays where it was.
  workspaceRowPastVerticalBar: {
    marginLeft: -2,
    marginRight: -6,
    paddingLeft: theme.spacing[2] + 2,
    paddingRight: theme.spacing[3] + 6,
  },
  workspaceRowIndentedPastVerticalBar: {
    paddingLeft: theme.spacing[2] + theme.spacing[2] + 2,
  },
  sidebarRowSelected: {
    backgroundColor: theme.colors.surfaceSidebarSelected,
  },
}));
