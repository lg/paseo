import { create } from "zustand";
import type { NativeMenuSnapshot } from "@/components/ui/menu/menu-headless";

/**
 * What the phone sidebar puts in the vertical bar while it's open. The sidebar draws over the
 * routes, but the bar's items belong to the route on screen, so the sidebar publishes its menus
 * here, collected from the same rows as its own buttons' menus, and that route's rail shows them.
 */
interface SidebarRailState {
  newWorkspaceMenu: NativeMenuSnapshot | null;
  helpMenu: NativeMenuSnapshot | null;
  hostsMenu: NativeMenuSnapshot | null;
  footerMoreMenu: NativeMenuSnapshot | null;
  setNewWorkspaceMenu: (menu: NativeMenuSnapshot) => void;
  setHelpMenu: (menu: NativeMenuSnapshot) => void;
  setHostsMenu: (menu: NativeMenuSnapshot) => void;
  setFooterMoreMenu: (menu: NativeMenuSnapshot) => void;
}

export const useSidebarRailStore = create<SidebarRailState>((set) => ({
  newWorkspaceMenu: null,
  helpMenu: null,
  hostsMenu: null,
  footerMoreMenu: null,
  setNewWorkspaceMenu: (newWorkspaceMenu) => set({ newWorkspaceMenu }),
  setHelpMenu: (helpMenu) => set({ helpMenu }),
  setHostsMenu: (hostsMenu) => set({ hostsMenu }),
  setFooterMoreMenu: (footerMoreMenu) => set({ footerMoreMenu }),
}));
