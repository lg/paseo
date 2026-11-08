import { create } from "zustand";
import { getIsElectron, isWeb } from "@/constants/platform";
import { invokeDesktopCommand } from "@/desktop/electron/invoke";

interface StageSwitchState {
  running: boolean;
  error: string | null;
}

// Switching this Mac and the iPhone to origin/lg. The desktop's main process runs it, so it
// outlives a reload of the window.
export const useStageSwitchStore = create<StageSwitchState>(() => ({
  running: false,
  error: null,
}));

// Starts the switch, or waits for the one already running. Reloads the window once it's built,
// which loads the head bundle.
export async function switchToHead(): Promise<void> {
  useStageSwitchStore.setState({ running: true, error: null });
  try {
    const result = await invokeDesktopCommand<StageSwitchState & { ok: boolean }>(
      "stage_switch_to_head",
    );
    if (result.ok && isWeb) {
      window.location.reload();
      return;
    }
    useStageSwitchStore.setState({ running: false, error: result.error });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    useStageSwitchStore.setState({ running: false, error: message });
  }
}

let resumed = false;

// Picks up a switch that was running or failed before the window reloaded.
export async function resumeStageSwitch(): Promise<void> {
  if (resumed || !getIsElectron()) return;
  resumed = true;
  try {
    const status = await invokeDesktopCommand<StageSwitchState>("stage_switch_status");
    if (status.running) await switchToHead();
    else useStageSwitchStore.setState({ error: status.error });
  } catch {
    // A desktop app from before the switch has no status to resume.
  }
}
