import { router, type Href } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type LayoutChangeEvent,
  Pressable,
  type PressableStateCallbackType,
  Text,
  View,
} from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useShallow } from "zustand/shallow";
import { Folder, MoreHorizontal, Server } from "lucide-react-native";
import { ProjectIconView } from "@/components/project-icon-view";
import { controlHeightForLayout } from "@/components/ui/control-geometry";
import type { HostBadgeModel } from "@/hosts/appearance";
import { HostCornerBadge } from "@/hosts/host-corner-badge";
import {
  resolveProjectIconHostBadge,
  useProjectIconHostBadges,
} from "@/hosts/use-project-icon-host-badges";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useAgentHistory } from "@/hooks/use-agent-history";
import type { SidebarProjectEntry } from "@/hooks/use-sidebar-workspaces-list";
import { createProjectIconTarget } from "@/projects/icon-target";
import { useProjectIcons } from "@/projects/icons";
import { useHostFeatureMap } from "@/runtime/host-features";
import { useHosts } from "@/runtime/host-runtime";
import { useSessionStore, type WorkspaceDescriptor } from "@/stores/session-store";
import { ICON_SIZE, SPACING, type Theme } from "@/styles/theme";
import { projectIconPlaceholderLabelFromDisplayName } from "@/utils/project-display-name";
import { shortenPath } from "@/utils/shorten-path";
import {
  resolveNewWorkspaceTargets,
  type SidebarProjectHostTarget,
  type SidebarProjectIconTarget,
} from "@/utils/sidebar-project-row-model";
import { buildNewWorkspaceRoute } from "@/utils/host-routes";
import {
  MenuItem,
  MenuSeparator,
  useIsCollectingNativeMenu,
  type NativeMenuImage,
} from "@/components/ui/menu";
import { deriveIdentityColorName, identityColor } from "@/styles/identity-colors";
import { imageMenuIcon, letterMenuIcon } from "@/vertical-bar/menu-icon";

interface LaunchableProject {
  key: string;
  project: SidebarProjectEntry;
  target: SidebarProjectHostTarget;
}

const MAX_LAUNCHABLE = 10;

function targetKey(serverId: string, projectId: string): string {
  return JSON.stringify([serverId, projectId]);
}

/**
 * When each project and host pair last had a workspace created, from every workspace the hosts
 * report, so workspaces made from the CLI or by agents count.
 */
function selectWorkspaceCreatedAt(state: {
  sessions: Record<string, { workspaces: Map<string, WorkspaceDescriptor> } | undefined>;
}): Record<string, number> {
  const latestByKey: Record<string, number> = {};
  for (const [serverId, session] of Object.entries(state.sessions)) {
    if (!session) continue;
    for (const workspace of session.workspaces.values()) {
      const createdAt = workspace.createdAt?.getTime();
      if (createdAt === undefined) continue;
      const key = targetKey(serverId, workspace.projectId);
      latestByKey[key] = Math.max(latestByKey[key] ?? 0, createdAt);
    }
  }
  return latestByKey;
}

/**
 * The project and host pairs that can start a workspace, the one with the most recently created
 * workspace first, archived or not. Pairs with no workspaces fill the remaining slots in sidebar
 * order.
 */
export function useLaunchableProjects(projects: SidebarProjectEntry[]): LaunchableProject[] {
  const hosts = useHosts();
  const serverIds = useMemo(() => hosts.map((host) => host.serverId), [hosts]);
  const supportsMultiplicityByServerId = useHostFeatureMap(serverIds, "workspaceMultiplicity");
  const workspaceCreatedAt = useSessionStore(useShallow(selectWorkspaceCreatedAt));
  const { agents: history } = useAgentHistory({});
  return useMemo(() => {
    // Hosts only report active workspaces, so archived ones come from History, dated by when
    // their agents started.
    const createdAtByKey = { ...workspaceCreatedAt };
    for (const agent of history) {
      if (!agent.archivedAt || !agent.projectPlacement) continue;
      const key = targetKey(agent.serverId, agent.projectPlacement.projectKey);
      createdAtByKey[key] = Math.max(createdAtByKey[key] ?? 0, agent.createdAt.getTime());
    }
    const items = projects.flatMap((project): LaunchableProject[] =>
      resolveNewWorkspaceTargets(project, supportsMultiplicityByServerId).map((target) => ({
        key: targetKey(target.serverId, target.projectId),
        project,
        target,
      })),
    );
    // A stable sort, so pairs with no workspaces keep their sidebar order behind the rest.
    const createdAtOf = (item: LaunchableProject) => createdAtByKey[item.key] ?? 0;
    return items.sort((a, b) => createdAtOf(b) - createdAtOf(a)).slice(0, MAX_LAUNCHABLE);
  }, [history, projects, supportsMultiplicityByServerId, workspaceCreatedAt]);
}

export interface ProjectLaunchEntry {
  key: string;
  name: string;
  hostLabel: string;
  /** Shown beside projects that share a name across hosts. */
  showHost: boolean;
  iconDataUri: string | null;
  /** For the generated icon when there's no image: its color comes from the view key. */
  viewKey: string;
  initial: string;
  launch: () => void;
}

/**
 * The launchable projects as plain entries, for menus that can't render the launcher's buttons,
 * such as the native menu in the iPhone Duo's vertical bar.
 */
export function useProjectLaunchEntries(projects: SidebarProjectEntry[]): ProjectLaunchEntry[] {
  const hosts = useHosts();
  const launchable = useLaunchableProjects(projects);
  const badges = useProjectIconHostBadges(projects);
  const iconTargets = useMemo(
    () =>
      launchable.flatMap(({ key, target }) => {
        const iconTarget = createProjectIconTarget({ projectViewKey: key, placement: target });
        return iconTarget ? [iconTarget] : [];
      }),
    [launchable],
  );
  const iconByKey = useProjectIcons({ projects: iconTargets });
  return useMemo(
    () =>
      launchable.map(({ key, project, target }) => ({
        key,
        name: project.projectName,
        hostLabel:
          hosts.find((host) => host.serverId === target.serverId)?.label?.trim() || target.serverId,
        showHost:
          resolveProjectIconHostBadge(badges, {
            serverId: target.serverId,
            projectName: project.projectName,
          }) !== null,
        iconDataUri: iconByKey.get(key) ?? null,
        viewKey: project.viewKey,
        initial: projectIconPlaceholderLabelFromDisplayName(project.projectName)
          .charAt(0)
          .toUpperCase(),
        launch: () =>
          router.navigate(
            buildNewWorkspaceRoute({
              serverId: target.serverId,
              sourceDirectory: target.iconWorkingDir,
              displayName: project.projectName,
              projectId: target.projectId,
            }) as Href,
          ),
      })),
    [badges, hosts, iconByKey, launchable],
  );
}

/** Opens the new workspace screen with no project chosen, like the launcher's trailing `...`. */
export function openNewWorkspaceScreen() {
  router.navigate(buildNewWorkspaceRoute() as Href);
}

/**
 * The project icons in the new workspace menu. Pressing one opens the new workspace screen for
 * that project on that host, and the trailing `...` opens it with no project chosen. A project
 * on several hosts gets one icon per host, and icons that share a name carry their host's badge.
 */
export function SidebarProjectLauncher({
  projects,
  projectIconTargets,
  onBeforeNavigate,
}: {
  projects: SidebarProjectEntry[];
  projectIconTargets: SidebarProjectIconTarget[];
  onBeforeNavigate?: () => void;
}) {
  const hosts = useHosts();
  const hostLabelByServerId = useMemo(
    () => new Map(hosts.map((host) => [host.serverId, host.label?.trim() || host.serverId])),
    [hosts],
  );
  const projectIconHostBadges = useProjectIconHostBadges(projects);
  const iconByProjectViewKey = useProjectIcons({ projects: projectIconTargets });
  const isCompact = useIsCompactFormFactor();
  // The icons stay on one line. Compact buttons are too wide for all of them, so it shows as
  // many as fit the measured width, keeping a slot for the `...`.
  const [compactFitCount, setCompactFitCount] = useState<number | null>(null);
  const handleCompactLayout = useCallback((event: LayoutChangeEvent) => {
    const width = event.nativeEvent.layout.width - SPACING[1.5] * 2;
    setCompactFitCount(Math.max(0, Math.floor(width / controlHeightForLayout("md", true)) - 1));
  }, []);
  const allLaunchable = useLaunchableProjects(projects);
  const launchable =
    isCompact && compactFitCount !== null ? allLaunchable.slice(0, compactFitCount) : allLaunchable;

  // Each icon shows its own host's icon. A host without one falls back to the project's icon,
  // which comes from the project's first host.
  const launchIconTargets = useMemo(
    () =>
      launchable.flatMap(({ key, target }) => {
        const iconTarget = createProjectIconTarget({ projectViewKey: key, placement: target });
        return iconTarget ? [iconTarget] : [];
      }),
    [launchable],
  );
  const iconByLaunchKey = useProjectIcons({ projects: launchIconTargets });
  const native = useIsCollectingNativeMenu();

  if (allLaunchable.length === 0) return null;
  // A native menu can't hold the icon row, so there each project is a row with its icon.
  if (native) return <ProjectLaunchRows projects={projects} onBeforeNavigate={onBeforeNavigate} />;

  return (
    <View
      style={styles.container}
      onLayout={isCompact ? handleCompactLayout : undefined}
      testID="sidebar-project-launcher"
    >
      {launchable.map((item) => (
        <ProjectLauncherButton
          key={item.key}
          project={item.project}
          target={item.target}
          iconDataUri={
            iconByLaunchKey.get(item.key) ?? iconByProjectViewKey.get(item.project.viewKey) ?? null
          }
          hostLabel={hostLabelByServerId.get(item.target.serverId) ?? item.target.serverId}
          hostBadge={resolveProjectIconHostBadge(projectIconHostBadges, {
            serverId: item.target.serverId,
            projectName: item.project.projectName,
          })}
          onBeforeNavigate={onBeforeNavigate}
        />
      ))}
      <AllProjectsButton onBeforeNavigate={onBeforeNavigate} />
    </View>
  );
}

function ProjectLaunchRows({
  projects,
  onBeforeNavigate,
}: {
  projects: SidebarProjectEntry[];
  onBeforeNavigate?: () => void;
}) {
  const { t } = useTranslation();
  const entries = useProjectLaunchEntries(projects);
  const go = (action: () => void) => () => {
    onBeforeNavigate?.();
    action();
  };
  return (
    <>
      {entries.map((entry) => (
        <MenuItem
          key={entry.key}
          nativeImage={nativeLaunchImage(entry)}
          description={entry.showHost ? entry.hostLabel : undefined}
          onSelect={go(entry.launch)}
        >
          {entry.name}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem systemImage="ellipsis" onSelect={go(openNewWorkspaceScreen)}>
        {t("newWorkspace.title")}
      </MenuItem>
    </>
  );
}

/**
 * The project's image as a native menu icon, or the generated letter icon `ProjectIconView` draws
 * without one.
 */
export function projectLaunchIcon(entry: ProjectLaunchEntry) {
  const image = entry.iconDataUri ? imageMenuIcon(entry.iconDataUri) : null;
  return (
    image ?? letterMenuIcon(entry.initial, identityColor(deriveIdentityColorName(entry.viewKey)))
  );
}

function nativeLaunchImage(entry: ProjectLaunchEntry): NativeMenuImage | undefined {
  const icon = projectLaunchIcon(entry);
  return icon ? { uri: icon.uri } : undefined;
}

function AllProjectsButton({ onBeforeNavigate }: { onBeforeNavigate?: () => void }) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const handlePress = useCallback(() => {
    onBeforeNavigate?.();
    router.navigate(buildNewWorkspaceRoute() as Href);
  }, [onBeforeNavigate]);
  const buttonStyle = useCallback(
    ({ hovered = false, pressed }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.button(isCompact),
      (hovered || pressed) && styles.buttonHighlighted,
    ],
    [isCompact],
  );
  return (
    <Pressable
      style={buttonStyle}
      testID="sidebar-project-launcher-all"
      accessibilityRole="button"
      accessibilityLabel={t("sidebar.actions.newWorkspace")}
      onPress={handlePress}
    >
      <ThemedEllipsis
        size={isCompact ? ICON_SIZE.lg : ICON_SIZE.md}
        uniProps={foregroundMutedColorMapping}
      />
    </Pressable>
  );
}

function ProjectLauncherButton({
  project,
  target,
  iconDataUri,
  hostLabel,
  hostBadge,
  onBeforeNavigate,
}: {
  project: SidebarProjectEntry;
  target: SidebarProjectHostTarget;
  iconDataUri: string | null;
  hostLabel: string;
  hostBadge: HostBadgeModel | null;
  onBeforeNavigate?: () => void;
}) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const displayName = project.projectName;
  const testID = `sidebar-project-launcher-${target.serverId}-${target.projectId}`;

  const handlePress = useCallback(() => {
    onBeforeNavigate?.();
    router.navigate(
      buildNewWorkspaceRoute({
        serverId: target.serverId,
        sourceDirectory: target.iconWorkingDir,
        displayName,
        projectId: target.projectId,
      }) as Href,
    );
  }, [displayName, onBeforeNavigate, target]);
  const buttonStyle = useCallback(
    ({ hovered = false, pressed }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.button(isCompact),
      (hovered || pressed) && styles.buttonHighlighted,
    ],
    [isCompact],
  );

  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <Pressable
          style={buttonStyle}
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.workspace.actions.createWorkspaceFor", {
            projectName: displayName,
          })}
          onPress={handlePress}
        >
          <ProjectIconView
            iconDataUri={iconDataUri}
            initial={projectIconPlaceholderLabelFromDisplayName(displayName)
              .charAt(0)
              .toUpperCase()}
            projectViewKey={project.viewKey}
            size={isCompact ? ICON_SIZE.lg : ICON_SIZE.md}
            textStyle={styles.fallbackText(isCompact)}
          />
          {hostBadge ? (
            <HostCornerBadge
              badge={hostBadge}
              size={isCompact ? 14 : 11}
              style={styles.hostBadgePosition(isCompact)}
              testID={`${testID}-host-badge`}
            />
          ) : null}
        </Pressable>
      </TooltipTrigger>
      <TooltipContent
        side="bottom"
        align="start"
        offset={8}
        maxWidth={TOOLTIP_WIDTH}
        style={styles.tooltip}
        testID={`${testID}-tooltip`}
      >
        <Text style={styles.tooltipTitle} numberOfLines={1}>
          {displayName}
        </Text>
        <View style={styles.tooltipRow}>
          <ThemedServer size={12} uniProps={foregroundMutedColorMapping} />
          <Text style={styles.tooltipRowText} numberOfLines={1}>
            {hostLabel}
          </Text>
        </View>
        <View style={styles.tooltipRow}>
          <ThemedFolder size={12} uniProps={foregroundMutedColorMapping} />
          <Text style={styles.tooltipRowText} numberOfLines={1}>
            {shortenPath(target.iconWorkingDir)}
          </Text>
        </View>
      </TooltipContent>
    </Tooltip>
  );
}

const TOOLTIP_WIDTH = 260;
const ThemedEllipsis = withUnistyles(MoreHorizontal);
const ThemedServer = withUnistyles(Server);
const ThemedFolder = withUnistyles(Folder);

const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const styles = StyleSheet.create((theme) => ({
  container: {
    flexDirection: "row",
    overflow: "hidden",
    padding: theme.spacing[1.5],
  },
  button: (isCompact: boolean) => ({
    width: controlHeightForLayout(isCompact ? "md" : "sm", isCompact),
    height: controlHeightForLayout(isCompact ? "md" : "sm", isCompact),
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.borderRadius.md,
  }),
  buttonHighlighted: {
    backgroundColor: theme.colors.interactionHighlight,
  },
  fallbackText: (isCompact: boolean) => ({
    fontSize: isCompact ? 11 : 9,
  }),
  // The icon's bottom-left corner, straddling its edge.
  hostBadgePosition: (isCompact: boolean) => ({
    left: isCompact ? 4 : 0,
    bottom: isCompact ? 4 : 0,
  }),
  // Matches the workspace hover card in components/workspace-hover-card.tsx.
  tooltip: {
    gap: theme.spacing[2],
    paddingVertical: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
  },
  tooltipTitle: {
    fontSize: theme.fontSize.base,
    color: theme.colors.popoverForeground,
  },
  tooltipRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
  },
  tooltipRowText: {
    flexShrink: 1,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
}));
