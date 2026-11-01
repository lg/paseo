import { ScheduleFormSheet } from "@/components/schedules/schedule-form-sheet";
import { useScheduleFormStore } from "@/stores/schedule-form-store";

/**
 * The schedule create and edit sheet, mounted once at the app root. The Scheduled sidebar drawer
 * lives in a panel that is held inactive while the sidebar is hidden, so a sheet it owned could
 * not open from the command center.
 */
export function ScheduleFormHost() {
  const request = useScheduleFormStore((state) => state.request);
  const close = useScheduleFormStore((state) => state.close);
  return (
    <ScheduleFormSheet
      serverId={request.mode === "edit" ? request.schedule.serverId : undefined}
      visible={request.mode !== "closed"}
      onClose={close}
      mode={request.mode === "edit" ? "edit" : "create"}
      schedule={request.mode === "edit" ? request.schedule : undefined}
    />
  );
}
