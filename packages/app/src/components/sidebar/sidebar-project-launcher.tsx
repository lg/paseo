import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, type Href } from "expo-router";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, type PressableStateCallbackType, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Folder, Server } from "lucide-react-native";
import { z } from "zod";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { DraggableRenderItemInfo } from "@/components/draggable-list.types";
import { ProjectIconView } from "@/components/project-icon-view";
import { SortableInlineList } from "@/components/sortable-inline-list";
import { buttonControlHeight } from "@/components/ui/control-geometry";
import type { HostBadgeModel } from "@/hosts/appearance";
import { HostCornerBadge } from "@/hosts/host-corner-badge";
import {
  resolveProjectIconHostBadge,
  useProjectIconHostBadges,
} from "@/hosts/use-project-icon-host-badges";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsCompactFormFactor } from "@/constants/layout";
import { applyStoredOrdering } from "@/hooks/sidebar-workspaces-view-model";
import type { SidebarProjectEntry } from "@/hooks/use-sidebar-workspaces-list";
import { createProjectIconTarget } from "@/projects/icon-target";
import { useProjectIcons } from "@/projects/icons";
import { useHostFeatureMap } from "@/runtime/host-features";
import { useHosts } from "@/runtime/host-runtime";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import { projectIconPlaceholderLabelFromDisplayName } from "@/utils/project-display-name";
import { shortenPath } from "@/utils/shorten-path";
import {
  resolveNewWorkspaceTargets,
  type SidebarProjectHostTarget,
  type SidebarProjectIconTarget,
} from "@/utils/sidebar-project-row-model";
import { buildNewWorkspaceRoute } from "@/utils/host-routes";

interface LaunchableProject {
  key: string;
  project: SidebarProjectEntry;
  target: SidebarProjectHostTarget;
}

const LauncherOrderSchema = z.strictObject({ order: z.array(z.string()) });

// The launcher keeps its own order, separate from the sidebar's project list. Projects missing
// from it keep their sidebar order after the stored ones.
const useLauncherOrderStore = create<{ order: string[]; setOrder: (order: string[]) => void }>()(
  persist(
    (set) => ({
      order: [],
      setOrder: (order) => set({ order }),
    }),
    {
      name: "sidebar-project-launcher-order",
      storage: createValidatedPersistStorage(AsyncStorage, LauncherOrderSchema),
      partialize: (state) => ({ order: state.order }),
    },
  ),
);

function launchableKey({ key }: LaunchableProject): string {
  return key;
}

/**
 * A line of project icons in the sidebar footer. Pressing one opens the new workspace screen for
 * that project on that host. A project on several hosts gets one icon per host, and icons that
 * share a name carry their host's badge. Dragging an icon reorders the line on web.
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
  const serverIds = useMemo(() => hosts.map((host) => host.serverId), [hosts]);
  const hostLabelByServerId = useMemo(
    () => new Map(hosts.map((host) => [host.serverId, host.label?.trim() || host.serverId])),
    [hosts],
  );
  const projectIconHostBadges = useProjectIconHostBadges(projects);
  const supportsMultiplicityByServerId = useHostFeatureMap(serverIds, "workspaceMultiplicity");
  const iconByProjectViewKey = useProjectIcons({ projects: projectIconTargets });
  const storedOrder = useLauncherOrderStore((state) => state.order);
  const setStoredOrder = useLauncherOrderStore((state) => state.setOrder);

  const launchable = useMemo(() => {
    const items = projects.flatMap((project): LaunchableProject[] => {
      const targets = resolveNewWorkspaceTargets(project, supportsMultiplicityByServerId);
      // A single-host project keeps its bare view key so its stored order carries over.
      return targets.map((target) => ({
        key:
          targets.length === 1
            ? project.viewKey
            : JSON.stringify([project.viewKey, target.serverId]),
        project,
        target,
      }));
    });
    return applyStoredOrdering({ items, storedOrder, getKey: launchableKey });
  }, [projects, storedOrder, supportsMultiplicityByServerId]);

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

  const handleDragEnd = useCallback(
    (items: LaunchableProject[]) => {
      // Keep keys of projects that are hidden right now, so they return to their old spot.
      const keys = items.map(launchableKey);
      const visible = new Set(keys);
      setStoredOrder([...keys, ...storedOrder.filter((key) => !visible.has(key))]);
    },
    [setStoredOrder, storedOrder],
  );

  const renderItem = useCallback(
    ({ item }: DraggableRenderItemInfo<LaunchableProject>) => (
      <ProjectLauncherButton
        launchKey={item.key}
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
    ),
    [
      hostLabelByServerId,
      iconByLaunchKey,
      iconByProjectViewKey,
      onBeforeNavigate,
      projectIconHostBadges,
    ],
  );

  if (launchable.length === 0) return null;

  return (
    <View style={styles.container} testID="sidebar-project-launcher">
      <SortableInlineList
        data={launchable}
        keyExtractor={launchableKey}
        disabled={launchable.length < 2}
        onDragEnd={handleDragEnd}
        renderItem={renderItem}
      />
    </View>
  );
}

function ProjectLauncherButton({
  launchKey,
  project,
  target,
  iconDataUri,
  hostLabel,
  hostBadge,
  onBeforeNavigate,
}: {
  launchKey: string;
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
  const testID = `sidebar-project-launcher-${launchKey}`;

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
        side="top"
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

const ThemedServer = withUnistyles(Server);
const ThemedFolder = withUnistyles(Folder);

const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const styles = StyleSheet.create((theme) => ({
  // Same inset as the footer icon line below it, so the first icon sits on its rail.
  container: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingHorizontal: theme.spacing[2],
    paddingTop: theme.spacing[1.5],
  },
  button: (isCompact: boolean) => ({
    width: isCompact ? buttonControlHeight.md : buttonControlHeight.xs,
    height: isCompact ? buttonControlHeight.md : buttonControlHeight.xs,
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
  // The icon's bottom-right corner, straddling its edge.
  hostBadgePosition: (isCompact: boolean) => ({
    right: isCompact ? 4 : 0,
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
