import { useMemo } from "react";
import { SYNCED_LOADER_DOT_COUNT } from "@/components/synced-loader-state";

const GRID_COLUMNS = 2;

export interface SyncedLoaderDotLayout {
  key: string;
  dotIndex: number;
  style: {
    width: number;
    height: number;
    borderRadius: number;
    backgroundColor: string;
    position: "absolute";
    left: number;
    top: number;
  };
}

/** The loader's 2x3 dot grid. Each platform draws the dots, which is where the animation lives. */
export function useSyncedLoaderLayout(size: number, color: string) {
  return useMemo(() => {
    // The 2x3 grid fills `size` exactly on its long axis: the dot is whatever is left after
    // the two gaps, not a floored integer. Flooring cost the grid up to a third of a dot per
    // row — at size 10 it drew 8pt of ink in a 10pt box and read as a small mark in a large
    // slot. Fractional dots are fine here; these are sub-pixel radii on a moving glyph.
    const gap = Math.max(1, Math.round(size * 0.12));
    const dotSize = Math.max(2, (size - gap * 2) / 3);
    const dots: SyncedLoaderDotLayout[] = Array.from(
      { length: SYNCED_LOADER_DOT_COUNT },
      (_, dotIndex) => ({
        key: `dot-${dotIndex}`,
        dotIndex,
        style: {
          width: dotSize,
          height: dotSize,
          borderRadius: dotSize / 2,
          backgroundColor: color,
          position: "absolute",
          left: (dotIndex % GRID_COLUMNS) * (dotSize + gap),
          top: Math.floor(dotIndex / GRID_COLUMNS) * (dotSize + gap),
        },
      }),
    );
    return {
      containerStyle: {
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
      } as const,
      gridStyle: { width: dotSize * 2 + gap, height: dotSize * 3 + gap * 2 },
      dots,
    };
  }, [color, size]);
}
