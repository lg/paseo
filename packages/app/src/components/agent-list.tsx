import { Modal } from "@/components/ui/modal";
import {
  View,
  Text,
  Pressable,
  RefreshControl,
  FlatList,
  type ListRenderItem,
  type PressableStateCallbackType,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCallback, useMemo, useState, type ReactElement } from "react";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useTimeAgo } from "@/hooks/use-time-ago";
import { type AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { useSessionStore } from "@/stores/session-store";
import { Archive, ChevronRight } from "lucide-react-native";
import { useProviderIcon } from "@/components/provider-icons";
import { navigateToAgent } from "@/utils/navigate-to-agent";
import { useArchiveAgent } from "@/hooks/use-archive-agent";
import { HighlightedText } from "@/components/ui/highlighted-text";
import { StatusBadge, type StatusBadgeVariant } from "@/components/ui/status-badge";
import { findHighlightRanges } from "@/components/ui/highlighted-text-segments";
import { archivedDayKey, archivedDayLabel } from "@/workspace/archived-workspaces";
import { ProjectIconView } from "@/components/project-icon-view";
import type { HostBadgeModel } from "@/hosts/appearance";
import { HostCornerBadge } from "@/hosts/host-corner-badge";
import {
  type ProjectIconHostBadges,
  resolveProjectIconHostBadge,
  useProjectIconHostBadges,
} from "@/hosts/use-project-icon-host-badges";
import { useHostProjects } from "@/projects/host-projects";
import { useHosts } from "@/runtime/host-runtime";
import type { SurfaceBackdrop } from "@/styles/surface-backdrop";
import { createProjectIconTarget, type ProjectIconTarget } from "@/projects/icon-target";
import { useProjectIcons } from "@/projects/icons";
import { createProjectViewKey } from "@/projects/workspace-structure";
import { projectIconPlaceholderLabelFromDisplayName } from "@/utils/project-display-name";

interface AgentListProps {
  agents: AggregatedAgent[];
  showCheckoutInfo?: boolean;
  isRefreshing?: boolean;
  onRefresh?: () => void;
  selectedAgentId?: string;
  onAgentSelect?: () => void;
  listFooterComponent?: ReactElement | null;
  showAttentionIndicator?: boolean;
  showHostColumn?: boolean;
  search?: string;
}

const HISTORY_MATCH_OPTIONS = { typoTolerant: true } as const;

type FlatListItem =
  | { type: "header"; key: string; label: string }
  | { type: "agent"; key: string; agent: AggregatedAgent };

/** One per host placement, so a project's sessions share an icon and its fallback color. */
function projectIconViewKey(agent: AggregatedAgent): string | null {
  const projectId = agent.projectPlacement?.projectKey;
  if (!projectId) return null;
  return createProjectViewKey({ kind: "placement", serverId: agent.serverId, projectId });
}

function useAgentProjectIcons(agents: readonly AggregatedAgent[]): Map<string, string | null> {
  const targets = useMemo(() => {
    const byViewKey = new Map<string, ProjectIconTarget>();
    for (const agent of agents) {
      const placement = agent.projectPlacement;
      const projectViewKey = projectIconViewKey(agent);
      if (!placement || !projectViewKey || byViewKey.has(projectViewKey)) continue;
      const { checkout } = placement;
      const target = createProjectIconTarget({
        projectViewKey,
        placement: {
          serverId: agent.serverId,
          // The daemon fills projectKey with the project id.
          projectId: placement.projectKey,
          iconWorkingDir: checkout.mainRepoRoot ?? checkout.worktreeRoot ?? checkout.cwd,
        },
      });
      if (target) byViewKey.set(projectViewKey, target);
    }
    return [...byViewKey.values()];
  }, [agents]);
  return useProjectIcons({ projects: targets });
}

const HOST_BADGE_SIZE = 10;

/** The row's background, matching the order its styles apply in. */
function resolveRowBackdrop(input: { isHovered: boolean; isSelected: boolean }): SurfaceBackdrop {
  if (input.isHovered) return "surface1";
  if (input.isSelected) return "surface2";
  return "surface0";
}

/** Badges follow the sidebar launcher: only on projects whose name exists on more than one host. */
function useAgentProjectIconHostBadges(): ProjectIconHostBadges {
  const hosts = useHosts();
  const serverIds = useMemo(() => hosts.map((host) => host.serverId), [hosts]);
  return useProjectIconHostBadges(useHostProjects(serverIds));
}

function SessionProjectIcon({
  agent,
  iconDataUri,
  hostBadge,
  backdrop,
}: {
  agent: AggregatedAgent;
  iconDataUri: string | null;
  hostBadge: HostBadgeModel | null;
  backdrop: SurfaceBackdrop;
}) {
  const { theme } = useUnistyles();
  const projectViewKey = projectIconViewKey(agent);
  if (!projectViewKey) return null;
  const projectName = agent.projectPlacement?.projectName ?? "";
  return (
    <View style={styles.projectIconWrap}>
      <ProjectIconView
        iconDataUri={iconDataUri}
        initial={projectIconPlaceholderLabelFromDisplayName(projectName).charAt(0).toUpperCase()}
        projectViewKey={projectViewKey}
        size={theme.iconSize.md}
        textStyle={styles.projectIconFallbackText}
      />
      {hostBadge ? (
        <HostCornerBadge
          badge={hostBadge}
          size={HOST_BADGE_SIZE}
          backdrop={backdrop}
          style={styles.hostBadgePosition}
          testID={`agent-row-host-badge-${agent.serverId}-${agent.id}`}
        />
      ) : null}
    </View>
  );
}

function SessionBadge({
  label,
  icon,
  tone = "neutral",
}: {
  label: string;
  icon?: ReactElement;
  tone?: "neutral" | "warning" | "danger";
}) {
  let variant: StatusBadgeVariant = "muted";
  if (tone === "warning") variant = "warning";
  else if (tone === "danger") variant = "error";
  return <StatusBadge label={label} variant={variant} leading={icon} />;
}

function SessionRowBadges({
  agent,
  archivedIcon,
  pendingPermissionCount,
  showDesktopAttention,
}: {
  agent: AggregatedAgent;
  archivedIcon: ReactElement;
  pendingPermissionCount: number;
  showDesktopAttention: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      {agent.archivedAt ? (
        <SessionBadge label={t("agentList.badges.archived")} icon={archivedIcon} />
      ) : null}
      {pendingPermissionCount > 0 ? (
        <SessionBadge
          label={t("agentList.badges.pending", { count: pendingPermissionCount })}
          tone="warning"
        />
      ) : null}
      {showDesktopAttention ? (
        <SessionBadge label={t("agentList.badges.attention")} tone="danger" />
      ) : null}
    </>
  );
}

function SessionRowTrailingAttention({
  isMobile,
  showAttentionIndicator,
  requiresAttention,
}: {
  isMobile: boolean;
  showAttentionIndicator: boolean;
  requiresAttention: boolean | undefined;
}) {
  const { t } = useTranslation();
  if (!isMobile || !showAttentionIndicator || !requiresAttention) {
    return null;
  }
  return (
    <View style={styles.rowTrailing}>
      <SessionBadge label={t("agentList.badges.attention")} tone="danger" />
    </View>
  );
}

function SessionRow({
  agent,
  search,
  isMobile,
  selectedAgentId,
  showAttentionIndicator,
  showHostColumn,
  projectIconDataUri,
  hostBadge,
  onPress,
  onLongPress,
}: {
  agent: AggregatedAgent;
  projectIconDataUri: string | null;
  hostBadge: HostBadgeModel | null;
  search?: string;
  isMobile: boolean;
  selectedAgentId?: string;
  showAttentionIndicator: boolean;
  showHostColumn: boolean;
  onPress: (agent: AggregatedAgent) => void;
  onLongPress: (agent: AggregatedAgent) => void;
}) {
  const { theme } = useUnistyles();
  const { t } = useTranslation();
  const agentKey = `${agent.serverId}:${agent.id}`;
  const isSelected = selectedAgentId === agentKey;
  const projectName = agent.projectPlacement?.projectName ?? "";
  const branch = agent.projectPlacement?.checkout.currentBranch ?? "";
  const workspaceName = agent.projectPlacement?.workspaceName ?? "";
  const ProviderIcon = useProviderIcon(agent.provider, agent.serverId);
  const pendingPermissionCount = agent.pendingPermissionCount ?? 0;
  const ranges = useMemo(
    () => ({
      // History search matches typo-tolerantly on the daemon, so the marks do too.
      workspace: findHighlightRanges(search ?? "", workspaceName, HISTORY_MATCH_OPTIONS),
      title: findHighlightRanges(search ?? "", agent.title ?? "", HISTORY_MATCH_OPTIONS),
      branch: findHighlightRanges(search ?? "", branch, HISTORY_MATCH_OPTIONS),
      project: findHighlightRanges(search ?? "", projectName, HISTORY_MATCH_OPTIONS),
    }),
    [search, workspaceName, agent.title, branch, projectName],
  );

  // Hover is tracked in state so the host badge's ring can match the row's background.
  const [isHovered, setIsHovered] = useState(false);
  const handleHoverIn = useCallback(() => setIsHovered(true), []);
  const handleHoverOut = useCallback(() => setIsHovered(false), []);
  const pressableStyle = useCallback(
    ({ pressed }: PressableStateCallbackType) => [
      styles.row,
      isSelected && styles.rowSelected,
      isHovered && styles.rowHovered,
      pressed && styles.rowPressed,
    ],
    [isHovered, isSelected],
  );

  const handlePress = useCallback(() => onPress(agent), [onPress, agent]);
  const handleLongPress = useCallback(() => onLongPress(agent), [onLongPress, agent]);

  const archivedIcon = useMemo(
    () => <Archive size={theme.fontSize.sm} color={theme.colors.foregroundMuted} />,
    [theme.fontSize.sm, theme.colors.foregroundMuted],
  );
  const showDesktopAttention =
    !isMobile && showAttentionIndicator && Boolean(agent.requiresAttention);

  const agentTitle = (
    <View style={styles.agentTitleRow}>
      <View style={styles.providerIconWrap}>
        <ProviderIcon size={theme.iconSize.sm} color={theme.colors.foregroundMuted} />
      </View>
      <HighlightedText
        text={agent.title || t("agentList.fallbackTitle")}
        ranges={ranges.title}
        style={styles.sessionTitle}
        numberOfLines={1}
        testID={`agent-row-title-${agent.serverId}-${agent.id}`}
      />
    </View>
  );

  return (
    <Pressable
      style={pressableStyle}
      onPress={handlePress}
      onLongPress={handleLongPress}
      onHoverIn={handleHoverIn}
      onHoverOut={handleHoverOut}
      accessibilityRole="button"
      testID={`agent-row-${agent.serverId}-${agent.id}`}
    >
      <View style={styles.rowContent}>
        <View style={styles.rowTitleRow}>
          <SessionProjectIcon
            agent={agent}
            iconDataUri={projectIconDataUri}
            hostBadge={hostBadge}
            backdrop={resolveRowBackdrop({ isHovered, isSelected })}
          />
          <HighlightedText
            text={workspaceName || projectName}
            ranges={workspaceName ? ranges.workspace : ranges.project}
            style={styles.workspaceTitleText}
            numberOfLines={1}
            testID={`agent-row-workspace-${agent.serverId}-${agent.id}`}
          />
          {!isMobile ? (
            <>
              <ChevronRight size={theme.iconSize.xs} color={theme.colors.foregroundMuted} />
              {agentTitle}
            </>
          ) : null}
          <SessionRowBadges
            agent={agent}
            archivedIcon={archivedIcon}
            pendingPermissionCount={pendingPermissionCount}
            showDesktopAttention={showDesktopAttention}
          />
        </View>
        {isMobile ? agentTitle : null}
        {isMobile ? (
          <View style={styles.rowMetaRow}>
            <HighlightedText
              text={projectName}
              ranges={ranges.project}
              style={styles.sessionMetaText}
              numberOfLines={1}
              testID={`agent-row-project-${agent.serverId}-${agent.id}`}
            />
            <Text style={styles.sessionMetaSeparator}>·</Text>
            <HighlightedText
              text={branch}
              ranges={ranges.branch}
              style={styles.sessionMetaText}
              numberOfLines={1}
              testID={`agent-row-branch-${agent.serverId}-${agent.id}`}
            />
            <Text style={styles.sessionMetaSeparator}>·</Text>
            <AgentActivityTime date={agent.lastActivityAt} isMobile />
            {showHostColumn && agent.serverLabel ? (
              <>
                <Text style={styles.sessionMetaSeparator}>·</Text>
                <Text style={styles.sessionMetaText} numberOfLines={1}>
                  {agent.serverLabel}
                </Text>
              </>
            ) : null}
          </View>
        ) : null}
      </View>
      {!isMobile ? (
        <View style={styles.rowColumns}>
          <HighlightedText
            text={projectName}
            ranges={ranges.project}
            style={styles.columnMeta}
            numberOfLines={1}
            testID={`agent-row-project-${agent.serverId}-${agent.id}`}
          />
          {showHostColumn ? (
            <Text style={styles.columnMetaHost} numberOfLines={1}>
              {agent.serverLabel}
            </Text>
          ) : null}
          <HighlightedText
            text={branch}
            ranges={ranges.branch}
            style={styles.columnMeta}
            numberOfLines={1}
            testID={`agent-row-branch-${agent.serverId}-${agent.id}`}
          />
          <AgentActivityTime date={agent.lastActivityAt} isMobile={false} />
        </View>
      ) : null}
      <SessionRowTrailingAttention
        isMobile={isMobile}
        showAttentionIndicator={showAttentionIndicator}
        requiresAttention={agent.requiresAttention}
      />
    </Pressable>
  );
}

function AgentActivityTime({ date, isMobile }: { date: Date; isMobile: boolean }) {
  const label = useTimeAgo(date);
  return (
    <Text style={isMobile ? styles.sessionMetaText : styles.columnMetaFixed} numberOfLines={1}>
      {label}
    </Text>
  );
}

export function AgentList({
  agents,
  isRefreshing = false,
  onRefresh,
  selectedAgentId,
  onAgentSelect,
  listFooterComponent,
  showAttentionIndicator = true,
  showHostColumn = false,
  search,
}: AgentListProps) {
  const { theme } = useUnistyles();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [actionAgent, setActionAgent] = useState<AggregatedAgent | null>(null);
  const isMobile = useIsCompactFormFactor();
  const { archiveAgent } = useArchiveAgent();
  const projectIcons = useAgentProjectIcons(agents);
  const projectIconHostBadges = useAgentProjectIconHostBadges();

  const actionClient = useSessionStore((state) =>
    actionAgent?.serverId ? (state.sessions[actionAgent.serverId]?.client ?? null) : null,
  );

  const isActionSheetVisible = actionAgent !== null;
  const isActionDaemonUnavailable = Boolean(actionAgent?.serverId && !actionClient);

  const handleAgentPress = useCallback(
    (agent: AggregatedAgent) => {
      if (isActionSheetVisible) {
        return;
      }

      const serverId = agent.serverId;
      const agentId = agent.id;

      onAgentSelect?.();
      navigateToAgent({
        serverId,
        agentId,
        workspaceId: agent.workspaceId,
        pin: true,
      });
    },
    [isActionSheetVisible, onAgentSelect],
  );

  const handleAgentLongPress = useCallback(
    (agent: AggregatedAgent) => {
      const isRunning = agent.status === "running";
      if (isRunning) {
        setActionAgent(agent);
        return;
      }

      const client = useSessionStore.getState().sessions[agent.serverId]?.client ?? null;
      if (!client) {
        setActionAgent(agent);
        return;
      }
      void archiveAgent({ serverId: agent.serverId, agentId: agent.id }).catch(() => {});
    },
    [archiveAgent],
  );

  const handleCloseActionSheet = useCallback(() => {
    setActionAgent(null);
  }, []);

  const handleArchiveAgent = useCallback(() => {
    if (!actionAgent || !actionClient) {
      return;
    }
    // Timeout errors are swallowed — the daemon will still process the archive
    void archiveAgent({ serverId: actionAgent.serverId, agentId: actionAgent.id }).catch(() => {});
    setActionAgent(null);
  }, [actionAgent, actionClient, archiveAgent]);

  // One section per local day, labeled like the sidebar's History: "Today", "Yesterday", the date.
  const flatItems = useMemo((): FlatListItem[] => {
    const now = new Date();
    const names = {
      today: t("agentList.dateSections.today"),
      yesterday: t("agentList.dateSections.yesterday"),
    };
    const days = new Map<string, { label: string; agents: AggregatedAgent[] }>();
    for (const agent of agents) {
      const dayKey = archivedDayKey(agent.lastActivityAt);
      let day = days.get(dayKey);
      if (!day) {
        day = { label: archivedDayLabel(agent.lastActivityAt, now, names), agents: [] };
        days.set(dayKey, day);
      }
      day.agents.push(agent);
    }

    const result: FlatListItem[] = [];
    for (const [dayKey, day] of days) {
      result.push({ type: "header", key: `header:${dayKey}`, label: day.label });
      for (const agent of day.agents) {
        result.push({ type: "agent", key: `${agent.serverId}:${agent.id}`, agent });
      }
    }
    return result;
  }, [agents, t]);

  const renderItem: ListRenderItem<FlatListItem> = useCallback(
    ({ item }) => {
      if (item.type === "header") {
        return (
          <View style={styles.sectionHeading}>
            <Text style={styles.sectionTitle}>{item.label}</Text>
          </View>
        );
      }
      const projectViewKey = projectIconViewKey(item.agent);
      return (
        <SessionRow
          agent={item.agent}
          projectIconDataUri={projectViewKey ? (projectIcons.get(projectViewKey) ?? null) : null}
          hostBadge={
            item.agent.projectPlacement
              ? resolveProjectIconHostBadge(projectIconHostBadges, {
                  serverId: item.agent.serverId,
                  projectName: item.agent.projectPlacement.projectName,
                })
              : null
          }
          search={search}
          isMobile={isMobile}
          selectedAgentId={selectedAgentId}
          showAttentionIndicator={showAttentionIndicator}
          showHostColumn={showHostColumn}
          onPress={handleAgentPress}
          onLongPress={handleAgentLongPress}
        />
      );
    },
    [
      handleAgentLongPress,
      handleAgentPress,
      isMobile,
      projectIconHostBadges,
      projectIcons,
      search,
      selectedAgentId,
      showAttentionIndicator,
      showHostColumn,
    ],
  );

  const keyExtractor = useCallback((item: FlatListItem) => item.key, []);

  const refreshColors = useMemo(
    () => [theme.colors.foregroundMuted],
    [theme.colors.foregroundMuted],
  );
  const sheetContainerStyle = useMemo(
    () => [styles.sheetContainer, { paddingBottom: Math.max(insets.bottom, theme.spacing[6]) }],
    [insets.bottom, theme.spacing],
  );
  const sheetArchiveTextStyle = useMemo(
    () => [styles.sheetArchiveText, isActionDaemonUnavailable && styles.sheetArchiveTextDisabled],
    [isActionDaemonUnavailable],
  );

  const refreshControl = useMemo(
    () =>
      onRefresh ? (
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={onRefresh}
          tintColor={theme.colors.foregroundMuted}
          colors={refreshColors}
        />
      ) : undefined,
    [onRefresh, isRefreshing, theme.colors.foregroundMuted, refreshColors],
  );

  return (
    <>
      <FlatList
        data={flatItems}
        style={styles.list}
        contentContainerStyle={styles.listContent}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        ListFooterComponent={listFooterComponent}
        refreshControl={refreshControl}
      />

      <Modal
        visible={isActionSheetVisible}
        animationType="fade"
        transparent
        onRequestClose={handleCloseActionSheet}
      >
        <View style={styles.sheetOverlay}>
          <Pressable style={styles.sheetBackdrop} onPress={handleCloseActionSheet} />
          <View style={sheetContainerStyle}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>
              {isActionDaemonUnavailable
                ? t("agentList.archiveSheet.hostOffline")
                : t("agentList.archiveSheet.runningAgent")}
            </Text>
            <View style={styles.sheetButtonRow}>
              <Pressable
                style={[styles.sheetButton, styles.sheetCancelButton]}
                onPress={handleCloseActionSheet}
                testID="agent-action-cancel"
              >
                <Text style={styles.sheetCancelText}>{t("common.actions.cancel")}</Text>
              </Pressable>
              <Pressable
                disabled={isActionDaemonUnavailable}
                style={[styles.sheetButton, styles.sheetArchiveButton]}
                onPress={handleArchiveAgent}
                testID="agent-action-archive"
              >
                <Text style={sheetArchiveTextStyle}>{t("agentList.archiveSheet.archive")}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  list: {
    flex: 1,
    minHeight: 0,
  },
  listContent: {
    paddingHorizontal: {
      xs: theme.spacing[3],
      md: theme.spacing[6],
    },
    paddingTop: theme.spacing[4],
    paddingBottom: theme.spacing[6],
    gap: theme.spacing[1],
  },
  sectionHeading: {
    marginTop: theme.spacing[2],
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingHorizontal: theme.spacing[3],
    marginBottom: theme.spacing[2],
  },
  sectionTitle: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foregroundMuted,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    borderRadius: {
      xs: theme.borderRadius.lg,
      md: 0,
    },
    marginBottom: {
      xs: theme.spacing[1],
      md: 0,
    },
  },
  rowContent: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
  },
  rowTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "nowrap",
    gap: theme.spacing[2],
    overflow: "hidden",
  },
  agentTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flexShrink: 1,
    minWidth: 0,
  },
  providerIconWrap: {
    flexShrink: 0,
  },
  projectIconWrap: {
    flexShrink: 0,
  },
  projectIconFallbackText: {
    fontSize: 9,
  },
  // Overhangs the icon's bottom-right corner, like the archived sidebar rows.
  hostBadgePosition: {
    right: -4,
    bottom: -4,
  },
  workspaceTitleText: {
    flexShrink: { xs: 1, md: 0 },
    maxWidth: { xs: "100%", md: 320 },
    fontSize: theme.fontSize.base,
    color: theme.colors.foreground,
  },
  rowMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[1],
    marginTop: 2,
  },
  rowTrailing: {
    marginLeft: theme.spacing[2],
  },
  rowSelected: {
    backgroundColor: theme.colors.surface2,
  },
  rowHovered: {
    backgroundColor: theme.colors.surface1,
  },
  rowPressed: {
    backgroundColor: theme.colors.surface2,
  },
  sessionTitle: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: theme.fontSize.base,
    fontWeight: "400",
    color: theme.colors.foregroundMuted,
  },
  sessionMetaText: {
    maxWidth: "100%",
    fontSize: theme.fontSize.base,
    color: theme.colors.foregroundMuted,
  },
  sessionMetaSeparator: {
    fontSize: theme.fontSize.base,
    color: theme.colors.foregroundMuted,
    opacity: 0.7,
  },
  rowColumns: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
    gap: theme.spacing[3],
  },
  columnMeta: {
    fontSize: theme.fontSize.base,
    color: theme.colors.foregroundMuted,
    flexShrink: 0,
    width: 132,
  },
  columnMetaFixed: {
    fontSize: theme.fontSize.base,
    color: theme.colors.foregroundMuted,
    flexShrink: 0,
    width: 72,
    textAlign: "right" as const,
  },
  columnMetaHost: {
    fontSize: theme.fontSize.base,
    color: theme.colors.foregroundMuted,
    flexShrink: 0,
    width: 120,
    marginLeft: theme.spacing[4],
    textAlign: "right" as const,
  },
  sheetOverlay: {
    flex: 1,
    justifyContent: "flex-end",
  },
  sheetBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  sheetContainer: {
    backgroundColor: theme.colors.surface2,
    borderTopLeftRadius: theme.borderRadius["2xl"],
    borderTopRightRadius: theme.borderRadius["2xl"],
    paddingHorizontal: theme.spacing[6],
    paddingTop: theme.spacing[4],
    gap: theme.spacing[4],
  },
  sheetHandle: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.foregroundMuted,
    opacity: 0.3,
  },
  sheetTitle: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    textAlign: "center",
  },
  sheetButtonRow: {
    flexDirection: "row",
    gap: theme.spacing[3],
  },
  sheetButton: {
    flex: 1,
    borderRadius: theme.borderRadius.lg,
    paddingVertical: theme.spacing[4],
    alignItems: "center",
    justifyContent: "center",
  },
  sheetArchiveButton: {
    backgroundColor: theme.colors.primary,
  },
  sheetArchiveText: {
    color: theme.colors.primaryForeground,
    fontWeight: theme.fontWeight.semibold,
    fontSize: theme.fontSize.base,
  },
  sheetArchiveTextDisabled: {
    opacity: 0.5,
  },
  sheetCancelButton: {
    backgroundColor: theme.colors.surface1,
  },
  sheetCancelText: {
    color: theme.colors.foreground,
    fontWeight: theme.fontWeight.semibold,
    fontSize: theme.fontSize.base,
  },
}));
