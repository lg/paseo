import type { WorkspaceLabelDefinition } from "@getpaseo/protocol/workspace-labels";
import type { PrHint } from "@/git/pr-hint";
import { selectCheckSummary, type CheckSummary } from "./check-summary";
import type { WorkspaceServiceSummary } from "./service-summary";

/**
 * What ends up on the line under a workspace title, in the order it is read: where the
 * workspace lives (its host, then its branch), what change it belongs to, whether that change
 * is passing, what it is running, and what someone filed it under. Identity first, then the
 * work, then the work's state, then the labels a person put on it.
 *
 * Labels are one item rather than one per label: they are drawn as a run of chips with a single
 * separator in front of them, so the line reads as four peers however many labels a workspace
 * carries.
 */
export type MetaRowItem =
  | { kind: "branch"; name: string }
  | { kind: "host" }
  | { kind: "changeRequest"; hint: PrHint }
  | { kind: "checks"; summary: CheckSummary }
  | { kind: "services"; summary: WorkspaceServiceSummary }
  | { kind: "labels"; labels: readonly WorkspaceLabelDefinition[] };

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
}): MetaRowItem[] {
  const { currentBranch, hasHostBadge, prHint, serviceSummary, labels } = input;
  const items: MetaRowItem[] = [];

  if (hasHostBadge) {
    items.push({ kind: "host" });
  }
  if (currentBranch) {
    items.push({ kind: "branch", name: currentBranch });
  }
  if (prHint) {
    items.push({ kind: "changeRequest", hint: prHint });
  }

  const summary = selectCheckSummary(prHint);
  if (summary) {
    items.push({ kind: "checks", summary });
  }

  if (serviceSummary) {
    items.push({ kind: "services", summary: serviceSummary });
  }

  if (labels.length > 0) {
    items.push({ kind: "labels", labels });
  }

  return items;
}
