import type { WorkspaceLabelDefinition } from "@getpaseo/protocol/workspace-labels";
import type { PrHint } from "@/git/pr-hint";
import type { WorkspaceSnoozeWake } from "@/workspace/snooze";
import { selectCheckSummary, type CheckSummary } from "./check-summary";
import type { WorkspaceServiceSummary } from "./service-summary";

/**
 * What ends up on the line under a workspace title, split into two groups:
 *
 * - Leading (left): any unacknowledged snooze wake, where the workspace lives (its host, then
 *   its branch), what it is running, and what someone filed it under.
 * - Trailing (right): the change request and its CI state, right-aligned under the title line's
 *   trailing stats so the leading items can use the rest of the row without being cut off early.
 *
 * Labels are one item rather than one per label: they are drawn as a run of chips with a single
 * separator in front of them, so the line reads as peers however many labels a workspace carries.
 */
export type LeadingMetaRowItem =
  | { kind: "snoozeWake"; wake: WorkspaceSnoozeWake }
  | { kind: "host" }
  | { kind: "schedule"; label: string }
  | { kind: "branch"; name: string }
  | { kind: "services"; summary: WorkspaceServiceSummary }
  | { kind: "labels"; labels: readonly WorkspaceLabelDefinition[] };

export interface TrailingMetaRowItem {
  kind: "changeRequest";
  hint: PrHint;
  checks: CheckSummary | null;
}

export type MetaRowItem = LeadingMetaRowItem | TrailingMetaRowItem;

export interface MetaRowGroups {
  leading: LeadingMetaRowItem[];
  trailing: TrailingMetaRowItem[];
}

/** Items whose text nobody keeps short: the host label, the branch and a service name. */
const OPEN_ENDED_KINDS: ReadonlySet<MetaRowItem["kind"]> = new Set(["host", "branch", "services"]);

/**
 * Whether an item stops at a fixed width. Only an open-ended one with something after it in its
 * group does, so one long name can't push the rest of the group off the line. The last leading
 * item takes whatever room the right-aligned PR group leaves behind.
 */
export function isMetaItemCapped(items: readonly MetaRowItem[], index: number): boolean {
  return index < items.length - 1 && OPEN_ENDED_KINDS.has(items[index].kind);
}

export type PrTone = "success" | "danger" | "warning" | "merged" | "muted";

/** Resolves the shared icon and number tone for the combined PR badge. */
export function resolvePrTone(hint: PrHint, checks: CheckSummary | null): PrTone {
  if (hint.state === "merged") return "merged";
  if (hint.state === "closed") return "muted";
  if (checks?.state === "passed") return "success";
  if (checks?.state === "failed") return "danger";
  if (checks?.state === "running") return "warning";
  return "muted";
}

/**
 * The right-aligned combined PR and CI status for a workspace row, shared with snoozed rows.
 * Only open change requests surface CI state; merged and closed rows report their PR state alone.
 */
export function selectMetaRowTrailingItems(prHint: PrHint | null): TrailingMetaRowItem[] {
  if (!prHint) return [];
  const checks = prHint.state === "open" ? selectCheckSummary(prHint) : null;
  return [{ kind: "changeRequest", hint: prHint, checks }];
}

/**
 * Which peers a row should draw, given what it knows.
 *
 * The host is filtered upstream, where the badge map is built: a host that should show nothing
 * has no badge to hand down, so by the time a row sees one it is meant to be drawn.
 */
export function selectMetaRowItems(input: {
  currentBranch: string | null;
  hasHostBadge: boolean;
  prHint: PrHint | null;
  serviceSummary: WorkspaceServiceSummary | null;
  labels: readonly WorkspaceLabelDefinition[];
  scheduledHint?: string | null;
  snoozeWake?: WorkspaceSnoozeWake | null;
}): MetaRowGroups {
  const { currentBranch, hasHostBadge, prHint, serviceSummary, labels, scheduledHint, snoozeWake } =
    input;
  const leading: LeadingMetaRowItem[] = [];

  if (snoozeWake) {
    leading.push({ kind: "snoozeWake", wake: snoozeWake });
  }
  if (hasHostBadge) {
    leading.push({ kind: "host" });
  }
  if (scheduledHint && !snoozeWake) {
    leading.push({ kind: "schedule", label: scheduledHint });
  }
  if (currentBranch) {
    leading.push({ kind: "branch", name: currentBranch });
  }
  if (serviceSummary) {
    leading.push({ kind: "services", summary: serviceSummary });
  }
  if (labels.length > 0) {
    leading.push({ kind: "labels", labels });
  }

  return { leading, trailing: selectMetaRowTrailingItems(prHint) };
}
