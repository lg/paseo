/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { resolveFeatureToggleGlyphState, useFeatureToggleCheck } from "./use-feature-toggle-check";

function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("useFeatureToggleCheck", () => {
  it("checks until the setter's check settles", async () => {
    const { result } = renderHook(() => useFeatureToggleCheck());
    const check = deferred();

    act(() => result.current.track(check.promise));
    expect(result.current.isChecking).toBe(true);

    await act(async () => check.resolve());
    expect(result.current.isChecking).toBe(false);
  });

  it("stays idle when the setter doesn't check", () => {
    const { result } = renderHook(() => useFeatureToggleCheck());

    act(() => result.current.track(undefined));
    expect(result.current.isChecking).toBe(false);
  });

  it("keeps checking until every overlapping check settles", async () => {
    const { result } = renderHook(() => useFeatureToggleCheck());
    const first = deferred();
    const second = deferred();

    act(() => {
      result.current.track(first.promise);
      result.current.track(second.promise);
    });
    await act(async () => first.resolve());
    expect(result.current.isChecking).toBe(true);

    await act(async () => second.resolve());
    expect(result.current.isChecking).toBe(false);
  });
});

describe("resolveFeatureToggleGlyphState", () => {
  it("shows a check over the toggle's value", () => {
    expect(resolveFeatureToggleGlyphState({ value: false, isChecking: true })).toBe("checking");
    expect(resolveFeatureToggleGlyphState({ value: true, isChecking: true })).toBe("checking");
    expect(resolveFeatureToggleGlyphState({ value: true, isChecking: false })).toBe("on");
    expect(resolveFeatureToggleGlyphState({ value: false, isChecking: false })).toBe("off");
  });
});
