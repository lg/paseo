import { useEffect, useId } from "react";
import { create } from "zustand";

/** The surface a screen shows beside a vertical bar's strip down the left side. */
export type LeadingStripSurface = "workspace" | "sidebar";

interface LeadingStripSurfaceState {
  owner: string | null;
  surface: LeadingStripSurface | null;
}

/**
 * The strip of a vertical bar down the left side sits outside the screens' own views, so a
 * screen can't paint it. The screen on display names its surface here instead, and
 * `SidebarUnderBarClearance` paints the strip to match. Without a name the strip shows the
 * stack's background.
 */
export const useLeadingStripSurfaceStore = create<LeadingStripSurfaceState>(() => ({
  owner: null,
  surface: null,
}));

/** Names this screen's surface for the left strip while `active`, which is while it's on display. */
export function usePublishLeadingStripSurface(surface: LeadingStripSurface, active: boolean): void {
  const owner = useId();
  useEffect(() => {
    if (!active) return;
    useLeadingStripSurfaceStore.setState({ owner, surface });
    return () => {
      // The next screen may have taken the strip already.
      if (useLeadingStripSurfaceStore.getState().owner === owner) {
        useLeadingStripSurfaceStore.setState({ owner: null, surface: null });
      }
    };
  }, [active, owner, surface]);
}
