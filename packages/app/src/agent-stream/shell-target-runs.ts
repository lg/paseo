import { summarizeShellCommand } from "@/tool-calls/shell-command-summary";
import type { StreamItem } from "@/types/stream";

// A shell row names the machine it runs on only when that machine changed since the previous
// shell row, so a run of ssh calls to one host shows the host once. Thinking and other tool rows
// sit inside a run. A user or assistant message ends it.

const targetByDetail = new WeakMap<object, string | null>();

/** `undefined` for rows that aren't shell calls, `null` for a shell call on this machine. */
function shellTarget(item: StreamItem): string | null | undefined {
  if (item.kind !== "tool_call" || item.payload.source !== "agent") return undefined;
  const detail = item.payload.data.detail;
  if (detail.type !== "shell") return undefined;
  let target = targetByDetail.get(detail);
  if (target === undefined) {
    target = summarizeShellCommand(detail.command).target ?? null;
    targetByDetail.set(detail, target);
  }
  return target;
}

function collectRepeatedTargets(
  items: readonly StreamItem[],
  previousTarget: string | null,
  repeated: Set<string>,
): string | null {
  let previous = previousTarget;
  for (const item of items) {
    if (item.kind === "user_message" || item.kind === "assistant_message") {
      previous = null;
      continue;
    }
    const target = shellTarget(item);
    if (target === undefined) continue;
    if (target !== null && target === previous) repeated.add(item.id);
    previous = target;
  }
  return previous;
}

/** Ids of the shell calls in `items` whose target matches the shell call before them. */
export function findRepeatedShellTargets(items: readonly StreamItem[]): ReadonlySet<string> {
  const repeated = new Set<string>();
  collectRepeatedTargets(items, null, repeated);
  return repeated;
}

/**
 * Walks the history once per history change and only the live head on streaming updates.
 * Returns whether a row's shell target repeats the previous shell row's.
 */
export function createShellTargetRuns() {
  let history: readonly StreamItem[] | undefined;
  let historyRepeated = new Set<string>();
  let historyEndTarget: string | null = null;

  return (nextHistory: readonly StreamItem[], head: readonly StreamItem[]) => {
    if (nextHistory !== history) {
      historyRepeated = new Set();
      historyEndTarget = collectRepeatedTargets(nextHistory, null, historyRepeated);
      history = nextHistory;
    }
    const headRepeated = new Set<string>();
    collectRepeatedTargets(head, historyEndTarget, headRepeated);
    const repeatedInHistory = historyRepeated;
    return (id: string) => repeatedInHistory.has(id) || headRepeated.has(id);
  };
}
