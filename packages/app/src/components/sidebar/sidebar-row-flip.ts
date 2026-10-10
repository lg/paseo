/**
 * Sidebar rows that slide to their new position when the list changes, keyed by testID. Only the
 * rows themselves match, never a container around them, so no row is moved twice.
 */
const FLIP_ROW_TEST_ID =
  /^sidebar-(?:workspace-row|project-row|project-new-workspace-row|project-show-more|status-group-show-more)-|^sidebar-status-group-(?!rows-)|^sidebar-pinned-(?:section-header|show-more)$/;

export function isSidebarFlipRow(testID: string): boolean {
  return FLIP_ROW_TEST_ID.test(testID);
}

export interface SidebarRowFlipPlan {
  /** Rows that moved, with the offset from their new position back to where they were. */
  moves: { key: string; offsetY: number }[];
  /** Rows that were not in the list before. */
  enters: string[];
}

/**
 * Compares row tops measured before and after a commit. An empty `before` means the list had no
 * rows yet (first load), so nothing animates in.
 */
export function planSidebarRowFlip(
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>,
): SidebarRowFlipPlan {
  const plan: SidebarRowFlipPlan = { moves: [], enters: [] };
  if (before.size === 0) return plan;
  for (const [key, top] of after) {
    const previousTop = before.get(key);
    if (previousTop === undefined) {
      plan.enters.push(key);
    } else if (Math.abs(previousTop - top) >= 1) {
      plan.moves.push({ key, offsetY: previousTop - top });
    }
  }
  return plan;
}
