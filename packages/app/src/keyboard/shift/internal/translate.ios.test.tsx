/**
 * @vitest-environment jsdom
 */
import { useRef, type ComponentType, type ReactNode } from "react";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeyboardTargetShiftContext } from "./context";

const setValueCalls: number[] = [];
const mockHeight = { kind: "height" };
const mockProgress = { kind: "progress" };

vi.mock("react-native", () => {
  const createAnimatedNode = () => ({
    interpolate: () => createAnimatedNode(),
  });
  return {
    Animated: {
      add: () => createAnimatedNode(),
      multiply: () => createAnimatedNode(),
      createAnimatedComponent: <T,>(Component: ComponentType<T>) => Component,
    },
    useAnimatedValue: (initial: number) => {
      const ref = useRef<{ _value: number; setValue: (next: number) => void } | null>(null);
      if (ref.current === null) {
        ref.current = {
          _value: initial,
          setValue: (next: number) => {
            setValueCalls.push(next);
          },
        };
      }
      return ref.current;
    },
    View: ({ children }: { children?: ReactNode }) => children ?? null,
  };
});

vi.mock("react-native-keyboard-controller", () => ({
  useKeyboardAnimation: () => ({ height: mockHeight, progress: mockProgress }),
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 24, left: 0 }),
}));

import { KeyboardTranslateView } from "./translate.ios";

describe("KeyboardTranslateView (iOS)", () => {
  const scheduledFrames: FrameRequestCallback[] = [];

  beforeEach(() => {
    setValueCalls.length = 0;
    scheduledFrames.length = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      scheduledFrames.push(callback);
      return scheduledFrames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      scheduledFrames[id - 1] = () => {};
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function flushFrames() {
    while (scheduledFrames.length > 0) {
      const frame = scheduledFrames.shift();
      frame?.(0);
    }
  }

  it("pushes the native driver after a target-shift change so a resize cannot leave a stale lift", () => {
    const { rerender } = render(
      <KeyboardTargetShiftContext.Provider value={278}>
        <KeyboardTranslateView keyboardGap={16}>
          <div />
        </KeyboardTranslateView>
      </KeyboardTargetShiftContext.Provider>,
    );
    act(() => flushFrames());
    expect(setValueCalls).toEqual([1]);

    // A re-render with the same resting lift does not re-push the driver.
    rerender(
      <KeyboardTargetShiftContext.Provider value={278}>
        <KeyboardTranslateView keyboardGap={16}>
          <div />
        </KeyboardTranslateView>
      </KeyboardTargetShiftContext.Provider>,
    );
    act(() => flushFrames());
    expect(setValueCalls).toEqual([1]);

    // When the keyboard hides, targetShift drops to 0 and the driver catches up one frame later.
    rerender(
      <KeyboardTargetShiftContext.Provider value={0}>
        <KeyboardTranslateView keyboardGap={16}>
          <div />
        </KeyboardTranslateView>
      </KeyboardTargetShiftContext.Provider>,
    );
    expect(setValueCalls).toEqual([1]);
    act(() => flushFrames());
    expect(setValueCalls).toEqual([1, 1]);
  });

  it("pushes zero when disabled and one when re-enabled", () => {
    const { rerender } = render(
      <KeyboardTargetShiftContext.Provider value={278}>
        <KeyboardTranslateView enabled keyboardGap={16}>
          <div />
        </KeyboardTranslateView>
      </KeyboardTargetShiftContext.Provider>,
    );
    act(() => flushFrames());
    expect(setValueCalls).toEqual([1]);

    rerender(
      <KeyboardTargetShiftContext.Provider value={278}>
        <KeyboardTranslateView enabled={false} keyboardGap={16}>
          <div />
        </KeyboardTranslateView>
      </KeyboardTargetShiftContext.Provider>,
    );
    act(() => flushFrames());
    expect(setValueCalls).toEqual([1, 0]);

    rerender(
      <KeyboardTargetShiftContext.Provider value={278}>
        <KeyboardTranslateView enabled keyboardGap={16}>
          <div />
        </KeyboardTranslateView>
      </KeyboardTargetShiftContext.Provider>,
    );
    act(() => flushFrames());
    expect(setValueCalls).toEqual([1, 0, 1]);
  });
});
