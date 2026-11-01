import { DiffStat } from "@/components/diff-stat";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";

/**
 * The slot to the right of a workspace title: the workspace's diff stat. Every row renderer asks
 * the same question so the kebab overlay geometry stays identical.
 */
export function hasSidebarWorkspaceTrailing(workspace: SidebarWorkspaceEntry): boolean {
  return workspace.diffStat !== null;
}

export function SidebarWorkspaceTrailingContent({
  workspace,
}: {
  workspace: SidebarWorkspaceEntry;
}) {
  if (!workspace.diffStat) return null;
  return (
    <DiffStat additions={workspace.diffStat.additions} deletions={workspace.diffStat.deletions} />
  );
}
