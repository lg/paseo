export const SAFE_ZONE_EDGE_TOLERANCE = 8;

export interface RectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface HoverSafeZoneTrackerInput {
  getTriggerRect: () => RectLike | null;
  getContentRect: () => RectLike | null;
  onEnterSafeZone: () => void;
  onLeaveSafeZone: () => void;
}

export interface HoverSafeZoneTracker {
  pointerMoved(x: number, y: number): void;
  pointerLeftWindow(): void;
  windowBlurred(): void;
}

// Tracks the pointer's position relative to a hover card's "safe zone": the
// trigger, the content, the gap bridge between them, and the diagonal transit
// corridor connecting the trigger to the content. The bridge and corridor let
// the pointer cross the visual gap without dropping the hover. Fires
// `onEnterSafeZone` on every move that lands inside (so consumers can refresh
// timers) and `onLeaveSafeZone` once per inside→outside transition.
export function createHoverSafeZoneTracker(input: HoverSafeZoneTrackerInput): HoverSafeZoneTracker {
  const { getTriggerRect, getContentRect, onEnterSafeZone, onLeaveSafeZone } = input;
  // The pointer opened the card, so we start inside.
  let wasInside = true;

  function leave(): void {
    if (!wasInside) return;
    wasInside = false;
    onLeaveSafeZone();
  }

  return {
    pointerMoved(x, y) {
      if (isInsideSafeZone(getTriggerRect(), getContentRect(), x, y)) {
        wasInside = true;
        onEnterSafeZone();
        return;
      }
      leave();
    },
    pointerLeftWindow: leave,
    windowBlurred: leave,
  };
}

/**
 * Axis-aligned bridge rectangle covering the gap between `trigger` and `content`,
 * widened along the cross-axis by `SAFE_ZONE_EDGE_TOLERANCE` so minor pointer drift
 * near the edges does not drop hover. Returns null when the two rects overlap on both axes.
 */
export function getHoverSafeZoneBridgeRect(
  trigger: RectLike | null,
  content: RectLike | null,
): RectLike | null {
  if (!trigger || !content) return null;

  const verticalGapTop = Math.min(trigger.bottom, content.bottom);
  const verticalGapBottom = Math.max(trigger.top, content.top);
  if (verticalGapTop < verticalGapBottom) {
    return {
      left: Math.min(trigger.left, content.left) - SAFE_ZONE_EDGE_TOLERANCE,
      right: Math.max(trigger.right, content.right) + SAFE_ZONE_EDGE_TOLERANCE,
      top: verticalGapTop,
      bottom: verticalGapBottom,
    };
  }

  const horizontalGapLeft = Math.min(trigger.right, content.right);
  const horizontalGapRight = Math.max(trigger.left, content.left);
  if (horizontalGapLeft < horizontalGapRight) {
    return {
      left: horizontalGapLeft,
      right: horizontalGapRight,
      top: Math.min(trigger.top, content.top) - SAFE_ZONE_EDGE_TOLERANCE,
      bottom: Math.max(trigger.bottom, content.bottom) + SAFE_ZONE_EDGE_TOLERANCE,
    };
  }

  return null;
}

function isInsideRect(rect: RectLike | null, x: number, y: number): boolean {
  if (!rect) return false;
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

function isInsideSafeZone(
  trigger: RectLike | null,
  content: RectLike | null,
  x: number,
  y: number,
): boolean {
  if (isInsideRect(trigger, x, y)) return true;
  if (isInsideRect(content, x, y)) return true;
  if (!trigger || !content) return false;
  return (
    isInsideRect(getHoverSafeZoneBridgeRect(trigger, content), x, y) ||
    isInsideVerticalCorridor(trigger, content, x, y) ||
    isInsideHorizontalCorridor(trigger, content, x, y)
  );
}

// Diagonal transit trapezoid from the trigger's vertical midpoint to the facing
// edge of a card above or below it, so moving diagonally from a narrow trigger
// toward a control on the far side of a wider card stays inside the safe zone.
function isInsideVerticalCorridor(
  trigger: RectLike,
  content: RectLike,
  x: number,
  y: number,
): boolean {
  const contentBelow = trigger.bottom <= content.top;
  const contentAbove = content.bottom <= trigger.top;
  if (!contentBelow && !contentAbove) return false;

  const startY = (trigger.top + trigger.bottom) / 2;
  const endY = contentBelow ? content.top : content.bottom;
  if (startY === endY) return false;
  const minY = Math.min(startY, endY);
  const maxY = Math.max(startY, endY);
  if (y < minY || y > maxY) return false;

  const t = (y - startY) / (endY - startY);
  const startLeft = trigger.left - SAFE_ZONE_EDGE_TOLERANCE;
  const startRight = trigger.right + SAFE_ZONE_EDGE_TOLERANCE;
  const endLeft = Math.min(trigger.left, content.left) - SAFE_ZONE_EDGE_TOLERANCE;
  const endRight = Math.max(trigger.right, content.right) + SAFE_ZONE_EDGE_TOLERANCE;
  const leftAtY = startLeft + t * (endLeft - startLeft);
  const rightAtY = startRight + t * (endRight - startRight);
  return x >= leftAtY && x <= rightAtY;
}

// Diagonal transit trapezoid from the trigger's horizontal midpoint to the facing
// edge of a card beside it.
function isInsideHorizontalCorridor(
  trigger: RectLike,
  content: RectLike,
  x: number,
  y: number,
): boolean {
  const contentRight = trigger.right <= content.left;
  const contentLeft = content.right <= trigger.left;
  if (!contentRight && !contentLeft) return false;

  const startX = (trigger.left + trigger.right) / 2;
  const endX = contentRight ? content.left : content.right;
  if (startX === endX) return false;
  const minX = Math.min(startX, endX);
  const maxX = Math.max(startX, endX);
  if (x < minX || x > maxX) return false;

  const t = (x - startX) / (endX - startX);
  const startTop = trigger.top - SAFE_ZONE_EDGE_TOLERANCE;
  const startBottom = trigger.bottom + SAFE_ZONE_EDGE_TOLERANCE;
  const endTop = Math.min(trigger.top, content.top) - SAFE_ZONE_EDGE_TOLERANCE;
  const endBottom = Math.max(trigger.bottom, content.bottom) + SAFE_ZONE_EDGE_TOLERANCE;
  const topAtX = startTop + t * (endTop - startTop);
  const bottomAtX = startBottom + t * (endBottom - startBottom);
  return y >= topAtX && y <= bottomAtX;
}
