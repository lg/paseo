/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act } from "@testing-library/react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RetainedPanel } from "./retained-panel";
import { ToolCallShimmerPulse } from "./tool-call-shimmer-pulse.web";

await vi.hoisted(async () => {
  (globalThis as unknown as { React: unknown }).React = await import("react");
});

describe("ToolCallShimmerPulse", () => {
  let container: HTMLDivElement;
  let root: Root;
  const cancel = vi.fn();
  const animate = vi.fn(
    (_keyframes: Keyframe[], _timing: KeyframeAnimationOptions) =>
      ({ cancel, startTime: null }) as unknown as Animation,
  );

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.animate = animate as unknown as HTMLElement["animate"];
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    animate.mockClear();
    cancel.mockClear();
  });

  const render = (active: boolean) =>
    root.render(
      <RetainedPanel active={active}>
        <ToolCallShimmerPulse durationSeconds={1.5} style={null}>
          <span>Shell</span>
        </ToolCallShimmerPulse>
      </RetainedPanel>,
    );

  it("pulses the highlight's opacity on the shared timeline", () => {
    act(() => render(true));

    expect(animate).toHaveBeenCalledTimes(1);
    const [keyframes, timing] = animate.mock.calls[0] ?? [];
    expect(keyframes?.map((frame) => Object.keys(frame))).toEqual([
      ["opacity"],
      ["opacity"],
      ["opacity"],
    ]);
    expect(timing).toMatchObject({ duration: 1500, iterations: Number.POSITIVE_INFINITY });
    expect(animate.mock.results[0]?.value.startTime).toBe(0);
    expect(container.textContent).toBe("Shell");
  });

  it("stops in a hidden retained panel", () => {
    act(() => render(true));
    act(() => render(false));

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(animate).toHaveBeenCalledTimes(1);
  });
});
