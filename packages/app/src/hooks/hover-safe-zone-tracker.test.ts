import { describe, expect, it } from "vitest";
import {
  createHoverSafeZoneTracker,
  getHoverSafeZoneBridgeRect,
  SAFE_ZONE_EDGE_TOLERANCE,
  type RectLike,
} from "@/hooks/hover-safe-zone-tracker";

const TRIGGER: RectLike = { left: 0, right: 100, top: 20, bottom: 60 };
const CONTENT: RectLike = { left: 120, right: 240, top: 20, bottom: 120 };

interface TrackerHandle {
  pointerMoved(x: number, y: number): void;
  pointerLeftWindow(): void;
  windowBlurred(): void;
  readonly enters: number;
  readonly leaves: number;
}

function createHandle(
  rects: { trigger: RectLike | null; content: RectLike | null } = {
    trigger: TRIGGER,
    content: CONTENT,
  },
): TrackerHandle {
  let enters = 0;
  let leaves = 0;
  const tracker = createHoverSafeZoneTracker({
    getTriggerRect: () => rects.trigger,
    getContentRect: () => rects.content,
    onEnterSafeZone: () => {
      enters += 1;
    },
    onLeaveSafeZone: () => {
      leaves += 1;
    },
  });
  return {
    pointerMoved: tracker.pointerMoved,
    pointerLeftWindow: tracker.pointerLeftWindow,
    windowBlurred: tracker.windowBlurred,
    get enters() {
      return enters;
    },
    get leaves() {
      return leaves;
    },
  };
}

describe("hover safe-zone tracker", () => {
  it("tracks transitions across trigger, bridge, content, and outside space", () => {
    const handle = createHandle();

    // Bridge between trigger and content.
    handle.pointerMoved(110, 40);
    expect(handle.enters).toBe(1);
    expect(handle.leaves).toBe(0);

    // Outside everything — fires leave once.
    handle.pointerMoved(300, 40);
    expect(handle.leaves).toBe(1);

    // Back into the bridge — fires enter again.
    handle.pointerMoved(130, 40);
    expect(handle.enters).toBe(2);
  });

  it("refreshes the safe-zone enter callback while moving inside", () => {
    const handle = createHandle();

    handle.pointerMoved(110, 40);
    handle.pointerMoved(130, 40);

    expect(handle.enters).toBe(2);
    expect(handle.leaves).toBe(0);
  });

  it("treats leaving the browser window as leaving the safe zone", () => {
    const handle = createHandle();

    handle.pointerLeftWindow();
    expect(handle.leaves).toBe(1);

    // Already outside — blur does not fire a second leave.
    handle.windowBlurred();
    expect(handle.leaves).toBe(1);
  });

  it("falls back to trigger-or-content membership when a rect is missing", () => {
    const handle = createHandle({ trigger: TRIGGER, content: null });

    // Inside the trigger.
    handle.pointerMoved(50, 40);
    expect(handle.enters).toBe(1);

    // Inside the (now-missing) bridge — counts as outside.
    handle.pointerMoved(110, 40);
    expect(handle.leaves).toBe(1);
  });

  it("bridges the gap to content above or below the trigger", () => {
    const handle = createHandle({
      trigger: { left: 100, right: 130, top: 60, bottom: 90 },
      content: { left: 0, right: 300, top: 0, bottom: 52 },
    });

    // In the gap between the card and the trigger below it.
    handle.pointerMoved(115, 56);
    expect(handle.enters).toBe(1);
    expect(handle.leaves).toBe(0);

    // Beside the trigger, past the gap — outside.
    handle.pointerMoved(200, 75);
    expect(handle.leaves).toBe(1);
  });

  it("treats overlapping trigger and content as having no bridge", () => {
    const handle = createHandle({
      trigger: { left: 0, right: 200, top: 0, bottom: 50 },
      content: { left: 100, right: 300, top: 40, bottom: 100 },
    });

    // Outside both rects, in the corner neither of them covers — should be outside.
    handle.pointerMoved(250, 20);
    expect(handle.enters).toBe(0);
    expect(handle.leaves).toBe(1);
    expect(
      getHoverSafeZoneBridgeRect(
        { left: 0, right: 200, top: 0, bottom: 50 },
        { left: 100, right: 300, top: 40, bottom: 100 },
      ),
    ).toBeNull();
  });

  it("allows diagonal movement and edge tolerance from a narrow trigger to a wide card below", () => {
    const trigger: RectLike = { left: 20, right: 115, top: 10, bottom: 32 };
    const content: RectLike = { left: 20, right: 384, top: 36, bottom: 130 };
    const handle = createHandle({ trigger, content });

    // Slight drift past the left edge of the gap stays inside tolerance.
    handle.pointerMoved(trigger.left - SAFE_ZONE_EDGE_TOLERANCE + 2, 34);
    expect(handle.enters).toBe(1);
    expect(handle.leaves).toBe(0);

    // Diagonal path from the pill toward a button on the right side of the wider card.
    handle.pointerMoved(150, 29);
    handle.pointerMoved(200, 33);
    expect(handle.enters).toBe(3);
    expect(handle.leaves).toBe(0);

    // Moving straight horizontally to a sibling control beside the pill leaves the safe zone.
    handle.pointerMoved(220, 18);
    expect(handle.leaves).toBe(1);
  });

  it("allows diagonal movement from a short trigger to a tall card beside it", () => {
    const trigger: RectLike = { left: 8, right: 240, top: 100, bottom: 136 };
    const content: RectLike = { left: 244, right: 544, top: 100, bottom: 260 };
    const handle = createHandle({ trigger, content });

    // Diagonal transit from the right half of the row toward the lower part of the card.
    handle.pointerMoved(200, 165);
    expect(handle.enters).toBe(1);
    expect(handle.leaves).toBe(0);

    // Straight down from the left half of the row is outside the corridor.
    handle.pointerMoved(50, 165);
    expect(handle.leaves).toBe(1);
  });

  it("computes the padded gap bridge rect for vertical and horizontal placements", () => {
    expect(
      getHoverSafeZoneBridgeRect(
        { left: 20, right: 115, top: 10, bottom: 32 },
        { left: 20, right: 384, top: 36, bottom: 130 },
      ),
    ).toEqual({
      left: 20 - SAFE_ZONE_EDGE_TOLERANCE,
      right: 384 + SAFE_ZONE_EDGE_TOLERANCE,
      top: 32,
      bottom: 36,
    });

    expect(getHoverSafeZoneBridgeRect(TRIGGER, CONTENT)).toEqual({
      left: 100,
      right: 120,
      top: 20 - SAFE_ZONE_EDGE_TOLERANCE,
      bottom: 120 + SAFE_ZONE_EDGE_TOLERANCE,
    });
  });
});
