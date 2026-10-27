import type { SidebarStateBucket } from "@/hooks/sidebar-workspaces-view-model";

export type SidebarGroupVisibilityPolicy<T> =
  | { kind: "pinned" }
  | { kind: "workspaces"; getStatusBucket: (item: T) => SidebarStateBucket };

// A placement can outrun its entry: a retained sidebar that is inactive (compact layout with the
// sidebar closed) or still waiting for sessions keeps an empty entry map. A missing entry renders
// no row, so it counts as Done and claims no slot past the limit.
export function createWorkspaceVisibilityPolicy<T extends { workspaceKey: string }>(
  entriesByKey: ReadonlyMap<string, { statusBucket: SidebarStateBucket }>,
): SidebarGroupVisibilityPolicy<T> {
  return {
    kind: "workspaces",
    getStatusBucket: (item) => entriesByKey.get(item.workspaceKey)?.statusBucket ?? "done",
  };
}

export function selectSidebarGroupVisibility<T>(
  items: readonly T[],
  expanded: boolean,
  policy: SidebarGroupVisibilityPolicy<T>,
) {
  const limit = policy.kind === "pinned" ? 20 : 7;
  const baseline = items.filter(
    (item, index) =>
      index < limit || (policy.kind === "workspaces" && policy.getStatusBucket(item) !== "done"),
  );
  return {
    visibleItems: expanded ? items.slice() : baseline,
    canToggle: baseline.length < items.length,
  };
}

/** A collapsed group still lists the workspace you are on, so it never drops out of the sidebar. */
export function selectCollapsedSidebarGroupRows<
  T extends { serverId: string; workspaceId: string },
>(items: readonly T[], selection: { serverId: string; workspaceId: string } | null): T[] {
  if (!selection) return [];
  return items.filter(
    (item) => item.serverId === selection.serverId && item.workspaceId === selection.workspaceId,
  );
}
