import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, type Href } from "expo-router";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, type PressableStateCallbackType, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { z } from "zod";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { DraggableRenderItemInfo } from "@/components/draggable-list.types";
import { ProjectIconView } from "@/components/project-icon-view";
import { SortableInlineList } from "@/components/sortable-inline-list";
import { buttonControlHeight } from "@/components/ui/control-geometry";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsCompactFormFactor } from "@/constants/layout";
import { applyStoredOrdering } from "@/hooks/sidebar-workspaces-view-model";
import type { SidebarProjectEntry } from "@/hooks/use-sidebar-workspaces-list";
import { useProjectIcons } from "@/projects/icons";
import { useHostFeatureMap } from "@/runtime/host-features";
import { useHosts } from "@/runtime/host-runtime";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";
import { ICON_SIZE } from "@/styles/theme";
import { projectIconPlaceholderLabelFromDisplayName } from "@/utils/project-display-name";
import {
  buildSidebarProjectRowModel,
  type SidebarProjectHostTarget,
  type SidebarProjectIconTarget,
} from "@/utils/sidebar-project-row-model";
import { buildNewWorkspaceRoute } from "@/utils/host-routes";

interface LaunchableProject {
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

function launchableKey({ project }: LaunchableProject): string {
  return project.viewKey;
}

/**
 * A line of project icons in the sidebar footer. Pressing one opens the new workspace screen for
 * that project, the same target as the project row's "+" action. Dragging an icon reorders the
 * line on web.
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
  const supportsMultiplicityByServerId = useHostFeatureMap(serverIds, "workspaceMultiplicity");
  const iconByProjectViewKey = useProjectIcons({ projects: projectIconTargets });
  const storedOrder = useLauncherOrderStore((state) => state.order);
  const setStoredOrder = useLauncherOrderStore((state) => state.setOrder);

  const launchable = useMemo(() => {
    const items = projects.flatMap((project): LaunchableProject[] => {
      const { trailingAction } = buildSidebarProjectRowModel({
        project,
        collapsed: true,
        supportsMultiplicityByServerId,
      });
      return trailingAction.kind === "new_workspace"
        ? [{ project, target: trailingAction.target }]
        : [];
    });
    return applyStoredOrdering({ items, storedOrder, getKey: launchableKey });
  }, [projects, storedOrder, supportsMultiplicityByServerId]);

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
        project={item.project}
        target={item.target}
        iconDataUri={iconByProjectViewKey.get(item.project.viewKey) ?? null}
        onBeforeNavigate={onBeforeNavigate}
      />
    ),
    [iconByProjectViewKey, onBeforeNavigate],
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
  project,
  target,
  iconDataUri,
  onBeforeNavigate,
}: {
  project: SidebarProjectEntry;
  target: SidebarProjectHostTarget;
  iconDataUri: string | null;
  onBeforeNavigate?: () => void;
}) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const displayName = project.projectName;
  const testID = `sidebar-project-launcher-${project.viewKey}`;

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
        </Pressable>
      </TooltipTrigger>
      <TooltipContent side="top" align="center" offset={8} testID={`${testID}-tooltip`}>
        <Text style={styles.tooltipText}>{displayName}</Text>
      </TooltipContent>
    </Tooltip>
  );
}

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
  tooltipText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.popoverForeground,
  },
}));
