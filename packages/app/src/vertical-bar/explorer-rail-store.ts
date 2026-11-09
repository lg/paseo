import { useEffect } from "react";
import type { SFSymbol } from "sf-symbols-typescript";
import { create } from "zustand";
import type { NativeMenuSnapshot } from "@/components/ui/menu/menu-headless";
import { useHasVerticalBarRail, useIsFoldableInnerScreen } from "./has-rail";
import { useRetainedPanelActive } from "@/components/retained-panel";
import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";

/** The explorer's tabs, which its panel hands to the vertical bar instead of drawing a tab strip. */
export interface ExplorerRailModel {
  paneId: string;
  tabs: readonly WorkspaceTabDescriptor[];
  activeTabId: string | null;
  selectTab: (tabId: string) => void;
}

/**
 * One of the explorer pane's header buttons, drawn by the bar instead of the pane's own header
 * row. `menu` makes it a menu, from the same rows as the pane's dropdown.
 */
export interface ExplorerRailAction {
  key: string;
  icon: SFSymbol;
  label: string;
  onPress?: () => void;
  menu?: NativeMenuSnapshot | null;
  selected?: boolean;
  disabled?: boolean;
}

interface ExplorerRailState {
  explorer: ExplorerRailModel | null;
  setExplorer: (explorer: ExplorerRailModel | null) => void;
  /** The open explorer tab's header buttons. */
  actions: readonly ExplorerRailAction[] | null;
  setActions: (actions: readonly ExplorerRailAction[] | null) => void;
}

/**
 * The explorer draws over the workspace, but the vertical bar's items belong to the workspace's
 * route, so the explorer publishes its tabs here and the workspace's rail shows them while it's
 * open.
 */
export const useExplorerRailStore = create<ExplorerRailState>((set) => ({
  explorer: null,
  setExplorer: (explorer) => set({ explorer }),
  actions: null,
  setActions: (actions) => set({ actions }),
}));

/**
 * Hands an explorer pane's header buttons to the bar while `actions` is set, and takes them back
 * when the pane goes away. Returns whether the bar shows them, in which case the pane leaves them
 * out of its own header.
 */
export function usePublishExplorerRailActions(
  actions: readonly ExplorerRailAction[] | null,
): boolean {
  const inBar = useExplorerActionsInBar();
  // Explorer tabs stay mounted behind the open one, so only the tab on display publishes.
  const active = useRetainedPanelActive();
  useEffect(() => {
    if (!inBar || !actions || !active) return;
    useExplorerRailStore.getState().setActions(actions);
    return () => {
      const store = useExplorerRailStore.getState();
      if (store.actions === actions) store.setActions(null);
    };
  }, [actions, active, inBar]);
  return inBar;
}

/**
 * Whether the explorer's header buttons belong in the system's bar: the vertical bar, or the
 * top bar on a foldable's inner screen in portrait.
 */
export function useExplorerActionsInBar(): boolean {
  const hasVerticalBar = useHasVerticalBarRail();
  const foldableInner = useIsFoldableInnerScreen();
  return hasVerticalBar || foldableInner;
}
