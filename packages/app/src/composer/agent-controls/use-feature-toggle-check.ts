import { useCallback, useState } from "react";

export type FeatureToggleGlyphState = "off" | "checking" | "on";

export function resolveFeatureToggleGlyphState(input: {
  value: boolean;
  isChecking: boolean;
}): FeatureToggleGlyphState {
  if (input.isChecking) {
    return "checking";
  }
  return input.value ? "on" : "off";
}

// Tracks the daemon check a toggle's setter returns, so the toggle can animate until it settles.
export function useFeatureToggleCheck(): {
  isChecking: boolean;
  track: (check: void | Promise<void>) => void;
} {
  const [pendingChecks, setPendingChecks] = useState(0);

  const track = useCallback((check: void | Promise<void>) => {
    if (!check) {
      return;
    }
    setPendingChecks((count) => count + 1);
    void (async () => {
      try {
        await check;
      } finally {
        setPendingChecks((count) => count - 1);
      }
    })();
  }, []);

  return { isChecking: pendingChecks > 0, track };
}
