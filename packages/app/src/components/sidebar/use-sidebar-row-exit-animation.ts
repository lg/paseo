import { useCallback, useEffect } from "react";
import type { LayoutChangeEvent } from "react-native";
import {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { SIDEBAR_ROWS_SLIDE_INTO_DRAWERS } from "@/components/sidebar/sidebar-row-flipper";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";

const EXIT_TIMING = { duration: 180, easing: Easing.inOut(Easing.quad) };

/** The drawer a workspace goes to when it leaves the list. */
export type SidebarRowDestination = "archived" | "scheduled";

interface SidebarRowExit {
  collapse: () => Promise<void>;
  restore: () => void;
}

/** The mounted rows by workspace key, so any menu or shortcut can collapse a row it doesn't own. */
const rowExits = new Map<string, SidebarRowExit>();

/**
 * Fades and collapses a workspace's sidebar row before it leaves the list, so the rows below slide
 * up into its place. Resolves once it has collapsed, or at once if the workspace has no row. Where
 * rows slide into drawers, snoozed rows and archived rows into an open Archived stack glide into
 * their drawer instead of collapsing in place.
 */
export function collapseSidebarRow(
  workspaceKey: string,
  destination: SidebarRowDestination,
): Promise<void> {
  const { archivedExpanded } = useSidebarCollapsedSectionsStore.getState();
  if (
    SIDEBAR_ROWS_SLIDE_INTO_DRAWERS &&
    (destination === "scheduled" || (destination === "archived" && archivedExpanded))
  ) {
    return Promise.resolve();
  }
  return rowExits.get(workspaceKey)?.collapse() ?? Promise.resolve();
}

/** Opens a collapsed row back up, for when the change that was to remove it failed. */
export function restoreSidebarRow(workspaceKey: string): void {
  rowExits.get(workspaceKey)?.restore();
}

/** The row's side of `collapseSidebarRow`. The row is expected to unmount once it has collapsed. */
export function useSidebarRowExitAnimation(workspaceKey: string) {
  const height = useSharedValue(0);
  const progress = useSharedValue(1);

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (progress.value === 1) {
        height.value = event.nativeEvent.layout.height;
      }
    },
    [height, progress],
  );

  const style = useAnimatedStyle(() =>
    progress.value === 1
      ? {}
      : { height: height.value * progress.value, opacity: progress.value, overflow: "hidden" },
  );

  useEffect(() => {
    const exit: SidebarRowExit = {
      collapse: () =>
        new Promise<void>((resolve) => {
          progress.value = withTiming(0, EXIT_TIMING, () => {
            runOnJS(resolve)();
          });
        }),
      restore: () => {
        progress.value = withTiming(1, EXIT_TIMING);
      },
    };
    rowExits.set(workspaceKey, exit);
    return () => {
      if (rowExits.get(workspaceKey) === exit) rowExits.delete(workspaceKey);
    };
  }, [progress, workspaceKey]);

  return { style, onLayout };
}
