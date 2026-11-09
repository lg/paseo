/**
 * Sidebar rows that slide to their new position when the list changes, keyed by testID. Only the
 * rows themselves match, never a container around them, so no row is moved twice.
 */
const FLIP_ROW_TEST_ID =
  /^sidebar-(?:workspace-row|archived-row|snoozed-row|archived-day|status-group-show-more)-|^sidebar-status-group-(?!rows-)|^sidebar-(?:pinned-section-header|pinned-show-more)$/;

export function isSidebarFlipRow(testID: string): boolean {
  return FLIP_ROW_TEST_ID.test(testID);
}

/**
 * The key a row is tracked by across commits. An archived row shares its live row's key, so
 * archiving slides the row from its spot in the list into the archived stack. A snoozed row keeps
 * its own: Scheduled sorts by wake time, so a slide would cross the rows around it.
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

/** Where a native row was drawn, and whether it sits in a drawer. */
export interface NativeSidebarRowSpot {
  top: number;
  inDrawer: boolean;
}

/**
 * The native flipper's plan. List rows move like on web. Rows in a drawer only fade in when they
 * arrive, from the list or from nowhere, since the drawer eases its own frame and a slide on top of
 * that would move them twice. A row leaving a drawer for the list fades in too.
 */
export function planNativeSidebarRowFlip(
  before: ReadonlyMap<string, NativeSidebarRowSpot>,
  after: ReadonlyMap<string, NativeSidebarRowSpot>,
): SidebarRowFlipPlan {
  const plan: SidebarRowFlipPlan = { moves: [], enters: [] };
  if (before.size === 0) return plan;
  for (const [key, spot] of after) {
    const previous = before.get(key);
    if (spot.inDrawer) {
      if (!previous?.inDrawer) plan.enters.push(key);
    } else if (!previous || previous.inDrawer) {
      plan.enters.push(key);
    } else if (Math.abs(previous.top - spot.top) >= 1) {
      plan.moves.push({ key, offsetY: previous.top - spot.top });
    }
  }
  return plan;
}
