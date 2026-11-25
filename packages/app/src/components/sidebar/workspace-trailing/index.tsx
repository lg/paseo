import { DiffStat } from "@/components/diff-stat";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";

const ZERO_DIFF_STAT = { additions: 0, deletions: 0 } as const;

export function resolveSidebarWorkspaceDiffStat(
  workspace: Pick<SidebarWorkspaceEntry, "diffStat" | "archiveHasUncommittedChanges">,
): { additions: number; deletions: number } | null {
  if (workspace.diffStat) return workspace.diffStat;
  // Older daemons return null diffStat for binary-only, empty, or mode-only dirty trees.
  if (workspace.archiveHasUncommittedChanges) return ZERO_DIFF_STAT;
  return null;
}

/**
 * The slot to the right of a workspace title: the workspace's diff stat. Every row renderer asks
 * the same question so the kebab overlay geometry stays identical.
 */
export function hasSidebarWorkspaceTrailing(workspace: SidebarWorkspaceEntry): boolean {
  return resolveSidebarWorkspaceDiffStat(workspace) !== null;
}

export function SidebarWorkspaceTrailingContent({
  workspace,
}: {
  workspace: SidebarWorkspaceEntry;
}) {
  const diffStat = resolveSidebarWorkspaceDiffStat(workspace);
  if (!diffStat) return null;
  return <DiffStat additions={diffStat.additions} deletions={diffStat.deletions} />;
}
