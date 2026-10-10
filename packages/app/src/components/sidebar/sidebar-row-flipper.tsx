import type { ReactNode } from "react";

/** Row move animations are web-only, see `sidebar-row-flipper.web.tsx`. */
export function SidebarRowFlipper({ children }: { resetKey: string; children: ReactNode }) {
  return children;
}
