import { router, type Href } from "expo-router";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, type PressableStateCallbackType, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { ProjectIconView } from "@/components/project-icon-view";
import { buttonControlHeight } from "@/components/ui/control-geometry";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsCompactFormFactor } from "@/constants/layout";
import type { SidebarProjectEntry } from "@/hooks/use-sidebar-workspaces-list";
import { useProjectIcons } from "@/projects/icons";
import { useHostFeatureMap } from "@/runtime/host-features";
import { useHosts } from "@/runtime/host-runtime";
import { ICON_SIZE } from "@/styles/theme";
import { projectIconPlaceholderLabelFromDisplayName } from "@/utils/project-display-name";
import {
  buildSidebarProjectRowModel,
  type SidebarProjectHostTarget,
  type SidebarProjectIconTarget,
} from "@/utils/sidebar-project-row-model";
import { buildNewWorkspaceRoute } from "@/utils/host-routes";

/**
 * A line of project icons in the sidebar footer. Pressing one opens the new workspace screen for
 * that project, the same target as the project row's "+" action.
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

  const launchable = useMemo(
    () =>
      projects.flatMap((project) => {
        const { trailingAction } = buildSidebarProjectRowModel({
          project,
          collapsed: true,
          supportsMultiplicityByServerId,
        });
        return trailingAction.kind === "new_workspace"
          ? [{ project, target: trailingAction.target }]
          : [];
      }),
    [projects, supportsMultiplicityByServerId],
  );

  if (launchable.length === 0) return null;

  return (
    <View style={styles.container} testID="sidebar-project-launcher">
      {launchable.map(({ project, target }) => (
        <ProjectLauncherButton
          key={project.viewKey}
          project={project}
          target={target}
          iconDataUri={iconByProjectViewKey.get(project.viewKey) ?? null}
          onBeforeNavigate={onBeforeNavigate}
        />
      ))}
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
