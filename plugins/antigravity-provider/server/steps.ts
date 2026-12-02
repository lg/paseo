import type {
  ProviderConnection,
  ProviderEvent,
  ProviderTimelineItem,
} from "@getpaseo/plugin/server/provider";
import { z } from "zod";

type ToolCallItem = Extract<ProviderTimelineItem, { type: "tool_call" }>;
type TimelineEvent = Extract<ProviderEvent, { type: "timeline.item" }>;
export type TodoTimelineItem = Extract<ProviderTimelineItem, { type: "todo" }>;
type TodoEntry = TodoTimelineItem["items"][number];

const agyStepSchema = z.object({
  title: z.string(),
  status: z.string(),
});

const agyUpdateStepsInputSchema = z.object({
  steps: z.array(agyStepSchema),
});

function mapStepEntry(step: z.infer<typeof agyStepSchema>, index: number): TodoEntry | null {
  const title = step.title.trim();
  if (!title) return null;

  switch (step.status) {
    case "done":
    case "completed":
      return { id: String(index), text: title, status: "completed", completed: true };
    case "skipped":
      return {
        id: String(index),
        text: `${title} (skipped)`,
        status: "completed",
        completed: true,
      };
    case "in_progress":
      return { id: String(index), text: title, status: "in_progress", completed: false };
    case "failed":
      return { id: String(index), text: `${title} (failed)`, status: "pending", completed: false };
    default:
      return { id: String(index), text: title, status: "pending", completed: false };
  }
}

export function mapUpdateStepsToTodo(item: ToolCallItem): TodoTimelineItem | null {
  if (item.detail.type !== "unknown") return null;
  const parsed = agyUpdateStepsInputSchema.safeParse(item.detail.input);
  if (!parsed.success) return null;

  const items: TodoEntry[] = [];
  for (const step of parsed.data.steps) {
    const mapped = mapStepEntry(step, items.length);
    if (mapped) items.push(mapped);
  }

  return {
    type: "todo",
    id: item.id,
    ...(item.revertToken !== undefined ? { revertToken: item.revertToken } : {}),
    items,
  };
}

function handleUpdateStepsToolCall(
  event: TimelineEvent,
  item: ToolCallItem,
  emittedByCallId: Map<string, string>,
  emit: (event: ProviderEvent) => void,
): void {
  const todo = mapUpdateStepsToTodo(item);
  if (!todo) {
    if (item.status === "running" || emittedByCallId.has(item.callId)) {
      return;
    }
    emit(event);
    return;
  }

  const signature = JSON.stringify(todo.items);
  if (emittedByCallId.get(item.callId) === signature) {
    return;
  }
  emittedByCallId.set(item.callId, signature);
  emit({ ...event, item: todo });
}

/** Translates Antigravity ACP's `update_steps` tool calls into canonical `todo` timeline items. */
export function wrapAntigravityStepsConnection(inner: ProviderConnection): ProviderConnection {
  const listeners = new Set<(event: ProviderEvent) => void>();
  const emittedBySession = new Map<string, Map<string, string>>();

  const emit = (event: ProviderEvent): void => {
    for (const listener of listeners) {
      listener(event);
    }
  };

  const sessionMap = (sessionId: string): Map<string, string> => {
    let map = emittedBySession.get(sessionId);
    if (!map) {
      map = new Map();
      emittedBySession.set(sessionId, map);
    }
    return map;
  };

  const unsubscribeInner = inner.onEvent((event) => {
    if ("sessionId" in event) {
      if (event.type === "session.closed" || event.type === "session.runtime_failed") {
        emittedBySession.delete(event.sessionId);
        emit(event);
        return;
      }
      if (
        event.type === "timeline.item" &&
        event.item.type === "tool_call" &&
        event.item.name === "update_steps"
      ) {
        handleUpdateStepsToolCall(event, event.item, sessionMap(event.sessionId), emit);
        return;
      }
    }
    emit(event);
  });

  return {
    version: inner.version,
    capabilities: inner.capabilities,
    async send(input) {
      if (input.type === "session.open") {
        emittedBySession.set(input.sessionId, new Map());
      } else if (input.type === "session.close") {
        emittedBySession.delete(input.sessionId);
      }
      await inner.send(input);
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async close() {
      unsubscribeInner();
      emittedBySession.clear();
      listeners.clear();
      await inner.close();
    },
  };
}
