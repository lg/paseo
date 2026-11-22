import { describe, expect, it } from "vitest";
import {
  hasVerticalStatusBar,
  resolveVerticalBarBottomInset,
  verticalStatusBarEdge,
} from "./vertical-status-bar";

describe("verticalStatusBarEdge", () => {
  it("finds the bar on the right of both of the iPhone Duo's screens", () => {
    expect(verticalStatusBarEdge({ left: 0, right: 86 })).toBe("right");
  });

  it("finds the bar on the left of the front screen held with its camera to the left", () => {
    expect(verticalStatusBarEdge({ left: 84, right: 0 })).toBe("left");
  });

  it("finds no bar on a phone held sideways, which has an inset on both sides", () => {
    expect(verticalStatusBarEdge({ left: 59, right: 59 })).toBeNull();
    expect(hasVerticalStatusBar({ left: 59, right: 59 })).toBe(false);
  });

  it("finds no bar on a screen with no side insets", () => {
    expect(verticalStatusBarEdge({ left: 0, right: 0 })).toBeNull();
  });
});

describe("resolveVerticalBarBottomInset", () => {
  it("gives back most of the bottom inset beside a bar on either side", () => {
    expect(resolveVerticalBarBottomInset({ bottom: 34, left: 0, right: 86 })).toBe(14);
    expect(resolveVerticalBarBottomInset({ bottom: 34, left: 84, right: 0 })).toBe(14);
  });

  it("keeps the bottom inset without a bar", () => {
    expect(resolveVerticalBarBottomInset({ bottom: 34, left: 0, right: 0 })).toBe(34);
  });
});
