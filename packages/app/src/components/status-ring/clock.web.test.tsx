/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act } from "@testing-library/react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStatusRingAnimationRef } from "./clock.web";

function Ring({ active }: { active: boolean }) {
  const ref = useStatusRingAnimationRef(active);
  return <div ref={ref as unknown as React.Ref<HTMLDivElement>} />;
}

describe("useStatusRingAnimationRef", () => {
  let container: HTMLDivElement;
  let root: Root;
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel, startTime: null }) as unknown as Animation);

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.animate = animate;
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

  it("does not animate a ring in an inactive retained panel", () => {
    act(() => root.render(<Ring active={false} />));

    expect(animate).not.toHaveBeenCalled();
  });

  it("starts on the shared timeline when the panel activates and stops when it deactivates", () => {
    act(() => root.render(<Ring active={false} />));
    act(() => root.render(<Ring active />));

    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.results[0]?.value.startTime).toBe(0);

    act(() => root.render(<Ring active={false} />));

    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
