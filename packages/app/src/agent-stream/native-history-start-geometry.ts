export function nativeHistoryStartGeometry(input: {
  contentHeight: number;
  viewportHeight: number;
  offsetY: number;
  topOverlayInset: number;
}) {
  const contentHeight = input.contentHeight - 32 - input.topOverlayInset;
  return {
    distanceFromHistoryStart: Math.max(0, input.offsetY - input.topOverlayInset - 32),
    isUnderfilled: contentHeight < input.viewportHeight,
  };
}

/**
 * Whether the list's viewport and content are both measured for its current container. The
 * content counts as measured once the list has placed its rows, or scrolled. A list with no rows
 * never places any, so its content is measured as soon as its viewport is: without this an empty
 * chat only left its initial fill if a scroll event happened to arrive.
 */
export function isNativeStreamMeasured(input: {
  containerKey: string | null;
  viewportMeasuredForKey: string | null;
  contentMeasuredForKey: string | null;
  rowCount: number;
}): boolean {
  if (input.viewportMeasuredForKey !== input.containerKey) return false;
  return input.rowCount === 0 || input.contentMeasuredForKey === input.containerKey;
}
