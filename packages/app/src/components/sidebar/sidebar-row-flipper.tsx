import type { ReactNode } from "react";

/** Row move animations are web-only, see `sidebar-row-flipper.web.tsx`. */
export const SIDEBAR_ROWS_FLIP = false;

export function SidebarRowFlipper({ children }: { resetKey: string; children: ReactNode }) {
  return children;
}
