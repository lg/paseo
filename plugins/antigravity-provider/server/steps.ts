import type { ProviderTimelineItem } from "@getpaseo/plugin/server/provider";
import { z } from "zod";

type ToolCallItem = Extract<ProviderTimelineItem, { type: "tool_call" }>;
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
