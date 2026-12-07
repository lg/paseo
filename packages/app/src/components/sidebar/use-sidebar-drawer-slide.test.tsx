/**
 * @vitest-environment jsdom
 */
import React, { useRef } from "react";
import { act } from "@testing-library/react";
import { createRoot, type Root } from "react-dom/client";
import type { View } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeNoTasksCollapseDelta,
  useSidebarNoTasksSlide,
} from "./use-sidebar-drawer-slide.web";

describe("computeNoTasksCollapseDelta", () => {
  it("moves half the collapsed drawer distance when no sibling drawer is overflowing", () => {
    const drawers = document.createElement("div");
    const working = document.createElement("div");
    const scheduled = document.createElement("div");
    const scheduledScroll = document.createElement("div");
    scheduledScroll.dataset.testid = "sidebar-scheduled-rows-scroll";
    Object.defineProperty(scheduledScroll, "clientHeight", { value: 0 });
    Object.defineProperty(scheduledScroll, "scrollHeight", { value: 0 });
    scheduled.appendChild(scheduledScroll);
    drawers.append(working, scheduled);

    expect(computeNoTasksCollapseDelta(working, 120)).toBe(60);
    expect(computeNoTasksCollapseDelta(working, 0)).toBe(0);
  });

  it("subtracts overflowing height that another open drawer absorbs before the stack shrinks", () => {
    const drawers = document.createElement("div");
    const working = document.createElement("div");
    const archived = document.createElement("div");
    const archivedScroll = document.createElement("div");
    archivedScroll.dataset.testid = "sidebar-archived-rows-scroll";
    Object.defineProperty(archivedScroll, "clientHeight", { value: 200 });
    Object.defineProperty(archivedScroll, "scrollHeight", { value: 240 });
    archived.appendChild(archivedScroll);
    drawers.append(working, archived);

    // 40px of the 120px collapse is absorbed by Archived growing, so the stack shrinks by 80px.
    expect(computeNoTasksCollapseDelta(working, 120)).toBe(40);
    // When overflow exceeds the collapse distance, the stack height does not change.
    expect(computeNoTasksCollapseDelta(working, 30)).toBe(0);
  });
});

describe("useSidebarNoTasksSlide", () => {
  let host: HTMLDivElement;
  let root: Root;
  let animateSpy: ReturnType<typeof vi.fn>;
  let currentTop: number;
  let currentViewportHeight: number;
  let currentTransform: string;

  function Harness({ drawersHeight }: { drawersHeight: number }) {
    const ref = useRef<HTMLDivElement | null>(null);
    useSidebarNoTasksSlide(ref as unknown as React.RefObject<View | null>, drawersHeight);
    return (
      <div data-testid="sidebar-status-list-scroll">
        <div ref={ref} data-testid="sidebar-no-tasks-content" />
      </div>
    );
  }

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    currentTop = 440;
    currentViewportHeight = 900;
    currentTransform = "none";

    window.matchMedia = vi.fn().mockReturnValue({ matches: false });
    animateSpy = vi.fn(() => ({
      id: "sidebar-no-tasks-slide",
      playState: "running",
      cancel: vi.fn(),
      onfinish: null,
    }));

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.dataset.testid === "sidebar-no-tasks-content") {
          return {
            top: currentTop,
            bottom: currentTop + 74,
            left: 0,
            right: 200,
            width: 200,
            height: 74,
            x: 0,
            y: currentTop,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return {
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
          width: 0,
          height: 0,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      },
    );

    vi.spyOn(window, "getComputedStyle").mockImplementation(
      () => ({ transform: currentTransform }) as CSSStyleDeclaration,
    );

    Object.defineProperty(HTMLElement.prototype, "animate", {
      configurable: true,
      writable: true,
      value: animateSpy,
    });
    Object.defineProperty(HTMLElement.prototype, "getAnimations", {
      configurable: true,
      writable: true,
      value: () => [],
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get() {
        return this.dataset.testid === "sidebar-status-list-scroll" ? currentViewportHeight : 0;
      },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it("skips initial measurement and slides smoothly when drawers expand", () => {
    act(() => root.render(<Harness drawersHeight={0} />));
    currentTop = 400;
    act(() => root.render(<Harness drawersHeight={94} />));
    expect(animateSpy).not.toHaveBeenCalled();

    currentTop = 340;
    act(() => root.render(<Harness drawersHeight={214} />));
    expect(animateSpy).toHaveBeenCalledTimes(1);
    expect(animateSpy).toHaveBeenCalledWith(
      [{ transform: "translateY(60px)" }, { transform: "translateY(0)" }],
      expect.objectContaining({ duration: 200, id: "sidebar-no-tasks-slide" }),
    );
  });

  it("does not slide on a window resize", () => {
    act(() => root.render(<Harness drawersHeight={94} />));
    currentViewportHeight = 700;
    currentTop = 300;
    act(() => root.render(<Harness drawersHeight={94} />));
    expect(animateSpy).not.toHaveBeenCalled();
  });

  it("hands off without jumping when a collapse transform already reached the new layout top", () => {
    currentTop = 340;
    act(() => root.render(<Harness drawersHeight={214} />));

    // Collapse animation held the empty state at +60px (visual top 400) before layout collapsed.
    currentTransform = "matrix(1, 0, 0, 1, 0, 60)";
    currentTop = 400;
    act(() => root.render(<Harness drawersHeight={94} />));
    expect(animateSpy).not.toHaveBeenCalled();
  });
});
