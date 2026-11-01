import { create } from "zustand";
import type { AggregatedSchedule } from "@/schedules/aggregated-schedules";

export type ScheduleFormRequest =
  | { mode: "closed" }
  | { mode: "create" }
  | { mode: "edit"; schedule: AggregatedSchedule };

interface ScheduleFormStoreState {
  request: ScheduleFormRequest;
  openCreate: () => void;
  openEdit: (schedule: AggregatedSchedule) => void;
  close: () => void;
}

/** Which schedule sheet is open. `ScheduleFormHost` renders it, the sidebar and command center open it. */
export const useScheduleFormStore = create<ScheduleFormStoreState>((set) => ({
  request: { mode: "closed" },
  openCreate: () => set({ request: { mode: "create" } }),
  openEdit: (schedule) => set({ request: { mode: "edit", schedule } }),
  close: () => set({ request: { mode: "closed" } }),
}));
