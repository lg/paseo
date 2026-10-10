/**
 * Sidebar rows that slide to their new position when the list changes, keyed by testID. Only the
 * rows themselves match, never a container around them, so no row is moved twice.
 */
const FLIP_ROW_TEST_ID =
  /^sidebar-(?:workspace-row|archived-row|archived-day|project-row|project-new-workspace-row|project-show-more|status-group-show-more)-|^sidebar-status-group-(?!rows-)|^sidebar-(?:pinned-section-header|pinned-show-more)$/;

export function isSidebarFlipRow(testID: string): boolean {
  return FLIP_ROW_TEST_ID.test(testID);
}

/**
 * The key a row is tracked by across commits. An archived row shares its live row's key, so
 * archiving slides the row from its spot in the list into the archived stack.
 */
export function sidebarFlipKey(testID: string): string {
  return testID.replace(/^sidebar-archived-row-/, "sidebar-workspace-row-");
}

/** How long a removed row's spot is kept for a row that comes back under the same key. */
const REMOVED_ROW_MEMORY_MS = 1000;

/**
 * Remembers where rows were when they left the list. An archived workspace leaves its group in one
 * render and joins the archived stack in a later one, once History has it, so its slide starts
 * from the spot remembered here.
 */
export class RemovedRowMemory {
  private readonly removed = new Map<string, { top: number; at: number }>();

  /** `before`, plus the remembered spot of each recently removed row that isn't in it. */
  withRemembered(before: ReadonlyMap<string, number>, now: number): Map<string, number> {
    const merged = new Map(before);
    for (const [key, { top, at }] of this.removed) {
      if (now - at > REMOVED_ROW_MEMORY_MS) this.removed.delete(key);
      else if (!merged.has(key)) merged.set(key, top);
    }
    return merged;
  }

  /** Records the rows a commit removed and forgets the ones it brought back. */
  update(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>, now: number) {
    for (const [key, top] of before) {
      if (!after.has(key)) this.removed.set(key, { top, at: now });
    }
    for (const key of after.keys()) this.removed.delete(key);
  }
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
