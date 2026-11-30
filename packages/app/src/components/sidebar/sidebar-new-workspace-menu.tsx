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
import { MenuItem, MenuRoot, MenuSeparator, MenuSurface, MenuTrigger } from "@/components/ui/menu";
import { HeadlessNativeMenu } from "@/components/ui/menu/menu-headless";
import { SidebarHelpMenuItems } from "@/components/sidebar/sidebar-help-menu";
import { useScheduleFormStore } from "@/stores/schedule-form-store";
import { useSidebarRailStore } from "@/vertical-bar/sidebar-rail-store";
import { isWeb } from "@/constants/platform";
import { ICON_SIZE, type Theme } from "@/styles/theme";

const ThemedPlus = withUnistyles(Plus);

const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

/**
 * The `+` at the top of the sidebar. It opens the project launcher below it, and picking a
 * project closes the menu before navigating. Absent while no project can start a workspace. `compact`
 * is the phone sidebar's larger touch size.
 */
export function SidebarNewWorkspaceMenu({
  onBeforeNavigate,
  compact = false,
}: {
  onBeforeNavigate?: () => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const { allProjects, allProjectIconTargets } = useSidebarModel();
  const hasLaunchable = useLaunchableProjects(allProjects).length > 0;
  const [open, setOpen] = useState(false);
  const handleBeforeNavigate = useCallback(() => {
    setOpen(false);
    onBeforeNavigate?.();
  }, [onBeforeNavigate]);
  const triggerStyle = useCallback(
    ({ hovered = false }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.trigger,
      compact && styles.triggerCompact,
      hovered && styles.triggerHovered,
    ],
    [compact],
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
        <ThemedPlus
          size={compact ? ICON_SIZE.lg : ICON_SIZE.sm}
          uniProps={foregroundMutedColorMapping}
        />
      </MenuTrigger>
      <MenuSurface
        align="end"
        sheetTitle={t("sidebar.actions.newWorkspace")}
        testID="sidebar-new-workspace-menu-content"
      >
        <SidebarProjectLauncher
          projects={allProjects}
          projectIconTargets={allProjectIconTargets}
          onBeforeNavigate={handleBeforeNavigate}
        />
      </MenuSurface>
    </MenuRoot>
  );
}

const styles = StyleSheet.create((theme) => ({
  trigger: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.borderRadius.md,
  },
  triggerCompact: {
    width: 32,
    height: 32,
  },
  triggerHovered: {
    backgroundColor: theme.colors.surfaceSidebarHover,
  },
}));

/**
 * The sidebar's menus as nodes for the vertical bar, which shows them while the phone sidebar is
 * open: the `+` menu's projects, with New schedule since the Scheduled section's own `+` gives way
 * to the bar, and the help menu. Rendered by the sidebar, which owns the projects.
 */
export function SidebarRailMenusSource({ onBeforeNavigate }: { onBeforeNavigate: () => void }) {
  const { t } = useTranslation();
  const { allProjects, allProjectIconTargets } = useSidebarModel();
  const setNewWorkspaceMenu = useSidebarRailStore((state) => state.setNewWorkspaceMenu);
  const setHelpMenu = useSidebarRailStore((state) => state.setHelpMenu);
  const openCreateSchedule = useScheduleFormStore((state) => state.openCreate);
  const handleNewSchedule = useCallback(() => openCreateSchedule(), [openCreateSchedule]);
  return (
    <>
      <HeadlessNativeMenu onChange={setNewWorkspaceMenu}>
        <SidebarProjectLauncher
          projects={allProjects}
          projectIconTargets={allProjectIconTargets}
          onBeforeNavigate={onBeforeNavigate}
        />
        <MenuSeparator />
        <MenuItem systemImage="calendar.badge.plus" onSelect={handleNewSchedule}>
          {t("sidebar.scheduled.newSchedule")}
        </MenuItem>
      </HeadlessNativeMenu>
      <HeadlessNativeMenu onChange={setHelpMenu}>
        <SidebarHelpMenuItems />
      </HeadlessNativeMenu>
    </>
  );
}
