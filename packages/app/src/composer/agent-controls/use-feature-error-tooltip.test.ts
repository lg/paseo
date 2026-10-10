/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURE_ERROR_TOOLTIP_MS, useFeatureErrorTooltip } from "./use-feature-error-tooltip";

describe("useFeatureErrorTooltip", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows an error until the timeout passes", () => {
    const { result } = renderHook(() => useFeatureErrorTooltip());

    act(() => result.current.show("Fast mode needs extra usage"));
    expect(result.current.message).toBe("Fast mode needs extra usage");

    act(() => vi.advanceTimersByTime(FEATURE_ERROR_TOOLTIP_MS - 1));
    expect(result.current.message).toBe("Fast mode needs extra usage");

    act(() => vi.advanceTimersByTime(1));
    expect(result.current.message).toBeNull();
  });

  it("clears the error right away and restarts the timeout for a new one", () => {
    const { result } = renderHook(() => useFeatureErrorTooltip());

    act(() => result.current.show("first"));
    act(() => result.current.clear());
    expect(result.current.message).toBeNull();

    act(() => result.current.show("second"));
    act(() => vi.advanceTimersByTime(FEATURE_ERROR_TOOLTIP_MS - 1));
    expect(result.current.message).toBe("second");
  });
});
