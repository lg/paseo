import { useCallback, useEffect, useState } from "react";

export const FEATURE_ERROR_TOOLTIP_MS = 6000;

// Holds the error from a rejected feature toggle so its tooltip can show it for a few seconds.
export function useFeatureErrorTooltip(): {
  message: string | null;
  show: (message: string) => void;
  clear: () => void;
} {
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (message === null) {
      return undefined;
    }
    const timer = setTimeout(() => setMessage(null), FEATURE_ERROR_TOOLTIP_MS);
    return () => clearTimeout(timer);
  }, [message]);

  const clear = useCallback(() => setMessage(null), []);
  return { message, show: setMessage, clear };
}
