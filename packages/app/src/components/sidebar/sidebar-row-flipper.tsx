import {
  Component,
  createContext,
  type ComponentRef,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
} from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { planNativeSidebarRowFlip } from "@/components/sidebar/sidebar-row-flip";

/**
 * Whether an archived row slides from the list onto an open Archived stack. Native drawers keep
 * their rows still, see `SidebarFlipRow`, so the row collapses in the list instead.
 */
export const SIDEBAR_ROWS_SLIDE_INTO_DRAWERS = false;

/** Matches the web flipper's slide. */
const TIMING = { duration: 200, easing: Easing.bezier(0.2, 0, 0, 1) };
/** Long enough for the re-render a drag's reorder causes, short enough to never swallow a later one. */
const SKIP_WINDOW_MS = 500;

interface FlipRow {
  inDrawer: boolean;
  /** The row's top as drawn, or null while it has no box, like in a closed drawer. */
  measure: () => number | null;
  slideFrom: (offsetY: number) => void;
  fadeIn: () => void;
}

interface MeasuredRow {
  row: FlipRow;
  top: number;
}

/** The mounted rows by flip key. A key can mount twice, e.g. Working's selected row while closed. */
const flipRows = new Map<string, Set<FlipRow>>();

function measureRows(): Map<string, MeasuredRow> {
  const measured = new Map<string, MeasuredRow>();
  for (const [key, rows] of flipRows) {
    for (const row of rows) {
      const top = row.measure();
      if (top === null) continue;
      measured.set(key, { row, top });
      break;
    }
  }
  return measured;
}

function toSpots(rows: Map<string, MeasuredRow>) {
  return new Map(
    Array.from(rows, ([key, { row, top }]) => [key, { top, inDrawer: row.inDrawer }] as const),
  );
}

let skipFlipUntil = 0;

/** Keeps the next re-render from animating, for a change the user already watched happen, like a drag. */
export function skipNextSidebarRowFlip(): void {
  skipFlipUntil = Date.now() + SKIP_WINDOW_MS;
}

interface SidebarRowFlipperProps {
  children: ReactNode;
}

/**
 * The native side of the web row flipper: whenever the list re-renders, list rows slide from where
 * they were to where they land, and new rows fade in, see `planNativeSidebarRowFlip`. Rows are
 * measured right before React commits and right after, while the shadow tree has the new layout but
 * nothing has been drawn yet.
 */
export class SidebarRowFlipper extends Component<SidebarRowFlipperProps> {
  getSnapshotBeforeUpdate(): Map<string, MeasuredRow> | null {
    if (Date.now() < skipFlipUntil) {
      skipFlipUntil = 0;
      return null;
    }
    return measureRows();
  }

  componentDidUpdate(
    _previous: SidebarRowFlipperProps,
    _state: unknown,
    before: Map<string, MeasuredRow> | null,
  ) {
    if (!before) return;
    const after = measureRows();
    const plan = planNativeSidebarRowFlip(toSpots(before), toSpots(after));
    for (const { key, offsetY } of plan.moves) after.get(key)?.row.slideFrom(offsetY);
    for (const key of plan.enters) after.get(key)?.row.fadeIn();
  }

  render() {
    return this.props.children;
  }
}

const InDrawerContext = createContext(false);

/** Marks the rows inside a sidebar drawer, which fade in but don't slide. */
export function SidebarDrawerRows({ children }: { children: ReactNode }) {
  return <InDrawerContext.Provider value>{children}</InDrawerContext.Provider>;
}

/**
 * A sidebar row the flipper moves. `flipKey` names the row across re-renders, so a workspace that
 * changes group slides from its old spot to its new one. The outer view is the one measured: it
 * holds the row's place in the layout, and only the inner one moves.
 */
export function SidebarFlipRow({ flipKey, children }: { flipKey: string; children: ReactNode }) {
  const inDrawer = useContext(InDrawerContext);
  const ref = useRef<ComponentRef<typeof View>>(null);
  const offsetY = useSharedValue(0);
  const opacity = useSharedValue(1);
  const style = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: offsetY.value }],
  }));

  // A layout effect, so a row that mounts in a commit is registered before the flipper measures.
  useLayoutEffect(() => {
    const row: FlipRow = {
      inDrawer,
      measure: () => {
        const rect = ref.current?.getBoundingClientRect();
        if (!rect || rect.height === 0) return null;
        return rect.top + offsetY.value;
      },
      slideFrom: (fromY) => {
        offsetY.value = withSequence(withTiming(fromY, { duration: 0 }), withTiming(0, TIMING));
      },
      fadeIn: () => {
        opacity.value = withSequence(withTiming(0, { duration: 0 }), withTiming(1, TIMING));
      },
    };
    let rows = flipRows.get(flipKey);
    if (!rows) {
      rows = new Set();
      flipRows.set(flipKey, rows);
    }
    rows.add(row);
    return () => {
      rows.delete(row);
      if (rows.size === 0 && flipRows.get(flipKey) === rows) flipRows.delete(flipKey);
    };
  }, [flipKey, inDrawer, offsetY, opacity]);

  return (
    <View ref={ref} collapsable={false}>
      <Animated.View style={style}>{children}</Animated.View>
    </View>
  );
}
