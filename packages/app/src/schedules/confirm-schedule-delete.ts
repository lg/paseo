import type { ScheduleSummary } from "@getpaseo/protocol/schedule/types";
import { confirmDialog } from "@/utils/confirm-dialog";
import { resolveScheduleTitle, scheduleProductName } from "@/utils/schedule-format";

export function confirmScheduleDelete(schedule: ScheduleSummary): Promise<boolean> {
  return confirmDialog({
    title: `Delete ${scheduleProductName(schedule).toLowerCase()}`,
    message: `Delete "${resolveScheduleTitle(schedule)}"? This cannot be undone.`,
    confirmLabel: "Delete",
    destructive: true,
  });
}
