import { describe, expect, it } from "vitest";
import { ARROW_SIZE, getArrowStyle } from "./tooltip-arrow";

const trigger = { x: 500, y: 700, width: 30, height: 30 };

describe("getArrowStyle", () => {
  it("points down at the trigger's center from a tooltip above it", () => {
    const style = getArrowStyle(trigger, { x: 400, y: 600, actualSide: "top" });

    expect(style.left).toBe(515 - 400 - ARROW_SIZE / 2);
    expect(style.bottom).toBeLessThan(0);
    expect(style).toMatchObject({ borderRightWidth: 1, borderBottomWidth: 1 });
  });

  it("points up from a tooltip that flipped below the trigger", () => {
    const style = getArrowStyle(trigger, { x: 420, y: 740, actualSide: "bottom" });

    expect(style.left).toBe(515 - 420 - ARROW_SIZE / 2);
    expect(style.top).toBeLessThan(0);
    expect(style).toMatchObject({ borderLeftWidth: 1, borderTopWidth: 1 });
  });

  it("points sideways at the trigger's middle from a tooltip beside it", () => {
    const style = getArrowStyle(trigger, { x: 540, y: 690, actualSide: "right" });

    expect(style.top).toBe(715 - 690 - ARROW_SIZE / 2);
    expect(style.left).toBeLessThan(0);
  });
});
