import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PressableStateCallbackType } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Plus } from "lucide-react-native";
import { useSidebarModel } from "@/components/sidebar/sidebar-model";
import {
  SidebarProjectLauncher,
  useLaunchableProjects,
} from "@/components/sidebar/sidebar-project-launcher";
import { MenuRoot, MenuSurface, MenuTrigger } from "@/components/ui/menu";
import { isWeb } from "@/constants/platform";
import type { Theme } from "@/styles/theme";

const ThemedPlus = withUnistyles(Plus);

const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

/**
 * The `+` beside the Workspaces heading. It opens the project launcher below it, and picking a
 * project closes the menu before navigating. Absent while no project can start a workspace.
 */
export function SidebarNewWorkspaceMenu({ onBeforeNavigate }: { onBeforeNavigate?: () => void }) {
  const { t } = useTranslation();
  const { projects, projectIconTargets } = useSidebarModel();
  const hasLaunchable = useLaunchableProjects(projects).length > 0;
  const [open, setOpen] = useState(false);
  const handleBeforeNavigate = useCallback(() => {
    setOpen(false);
    onBeforeNavigate?.();
  }, [onBeforeNavigate]);
  const triggerStyle = useCallback(
    ({ hovered = false }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.trigger,
      hovered && styles.triggerHovered,
    ],
    [],
  );

  if (!hasLaunchable) return null;

  return (
    <MenuRoot compactMode="sheet" open={open} onOpenChange={setOpen}>
      <MenuTrigger
        style={triggerStyle}
        accessibilityRole={isWeb ? undefined : "button"}
        accessibilityLabel={t("sidebar.actions.newWorkspace")}
        testID="sidebar-new-workspace-menu"
      >
        <ThemedPlus size={14} uniProps={foregroundMutedColorMapping} />
      </MenuTrigger>
      <MenuSurface
        align="end"
        sheetTitle={t("sidebar.actions.newWorkspace")}
        testID="sidebar-new-workspace-menu-content"
      >
        <SidebarProjectLauncher
          projects={projects}
          projectIconTargets={projectIconTargets}
          onBeforeNavigate={handleBeforeNavigate}
        />
      </MenuSurface>
    </MenuRoot>
  );
}

const styles = StyleSheet.create((theme) => ({
  // Matches the display preferences trigger beside it.
  trigger: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.borderRadius.md,
  },
  triggerHovered: {
    backgroundColor: theme.colors.surfaceSidebarHover,
  },
}));
