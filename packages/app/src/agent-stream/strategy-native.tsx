import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Dimensions,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView,
  type ScrollViewProps,
  type ViewStyle,
} from "react-native";
import {
  LegendList,
  type LegendListRef,
  type LegendListRenderItemProps,
  useSyncLayout,
} from "@legendapp/list/react-native";
import { withUnistyles } from "react-native-unistyles";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { LoadingState } from "@/components/ui/loading-state";
import { Button } from "@/components/ui/button";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useNativeSplashHold } from "@/native-splash";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useTranslation } from "react-i18next";
import { getStreamItemMessageId, type StreamItem } from "@/types/stream";
import type { Theme } from "@/styles/theme";
import { useStableEvent } from "@/hooks/use-stable-event";
import { useIsMobilePanelActive } from "@/mobile-panels/provider";
import {
  EMPTY_STICKY_STATE,
  resolveNativeStickyAnchorBounds,
  resolveStickyPromptFrame,
  type StickyLastMessageState,
  type StickyLastMessageStore,
  type StickyUserMessageAnchor,
} from "./sticky-last-message/model";
import { shouldAnimateNativeScrollToBottom } from "./native-scroll-animation";
import { useRevisedHistoryRows } from "./history-row-revision";
import { useBottomAnchorController } from "./bottom-anchor-controller";
import { useScrollKeyboardDismiss } from "./scroll-keyboard-dismiss/use-scroll-keyboard-dismiss";
import {
  createNativeDisclosureHold,
  disclosureAnchor,
  createEndHoldDistance,
  type EndHoldDistance,
} from "./native-disclosure-hold";
import { EndPinnedScrollView } from "./native-end-pin";
import { createNewRowEstimates } from "./new-row-estimates";
import { createInitialDrawDistanceExpansion } from "./initial-draw-distance";
import type {
  DisclosureTriggerEdge,
  StreamRenderInput,
  StreamStrategy,
  StreamViewportHandle,
} from "./strategy";
import { createStreamStrategy, isNearBottomForStreamRenderStrategy } from "./strategy";
import {
  isHistoryStartLoadingOperation,
  type HistoryStartPaginationInput,
} from "./history-start-pagination";
import { useHistoryStartPagination } from "./use-history-start-pagination";
import {
  isNativeStreamMeasured,
  nativeHistoryStartGeometry,
} from "./native-history-start-geometry";
import { useStreamTopOverlayInset } from "./top-overlay";
import {
  createHistoryStartSettleScheduler,
  type HistoryStartSettleScheduler,
} from "./history-start-settle-scheduler";

const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);
const foregroundMutedColorMapping = (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
});
const HISTORY_START_SLOT_HEIGHT = 32;
const historyStartSlotStyle: ViewStyle = {
  alignItems: "center",
  justifyContent: "center",
  height: HISTORY_START_SLOT_HEIGHT,
  flexShrink: 0,
};

function resolveNativeStickyPromptFrame(input: {
  anchors: readonly StickyUserMessageAnchor[] | undefined;
  stickyStore: StickyLastMessageStore;
  isViewportVisible: boolean;
  isListPlaced: boolean;
  listState: ReturnType<LegendListRef["getState"]> | undefined;
  contentHeight: number;
  viewportHeight: number;
  offsetY: number;
}): StickyLastMessageState {
  const {
    anchors,
    stickyStore,
    isViewportVisible,
    isListPlaced,
    listState,
    contentHeight,
    viewportHeight,
    offsetY,
  } = input;
  if (!anchors || anchors.length === 0 || !isViewportVisible || !isListPlaced || !listState) {
    return EMPTY_STICKY_STATE;
  }
  const canScroll =
    contentHeight > viewportHeight + 1 || anchors.some((anchor) => anchor.aboveWindow);
  if (!canScroll) {
    return EMPTY_STICKY_STATE;
  }
  return resolveStickyPromptFrame({
    anchors,
    canScroll: true,
    getStickyHeight: stickyStore.getHeight,
    measureAnchorBounds: (anchor) => {
      const index = listState.indexByKey(anchor.id);
      if (index === undefined) {
        return null;
      }
      const position = listState.positionAtIndex(index);
      if (position !== undefined) {
        return resolveNativeStickyAnchorBounds({
          anchor,
          top: HISTORY_START_SLOT_HEIGHT + position - offsetY,
          inlineMetrics: stickyStore.getInlineMetrics(anchor.id),
          isRowVisible: typeof listState.start === "number" && index >= listState.start,
        });
      }
      return {
        top: index < listState.start ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
        bottom: null,
      };
    },
  });
}
const HISTORY_START_SETTLE_FRAMES = 2;
// Rendered distance on each side of the viewport. Smaller values blank the viewport while a fling
// crosses rows that were never measured (docs/agent-stream-disclosure.md).
const NATIVE_STREAM_DRAW_DISTANCE = 2000;
// Keep initial placement focused on visible rows so onReady fires quickly; InitialDrawDistanceExpansion
// widens this to NATIVE_STREAM_DRAW_DISTANCE two frames after placement.
const INITIAL_NATIVE_STREAM_DRAW_DISTANCE = 250;
// Following resumes after a disclosure or a user scroll only from the end, so resuming never moves
// the rows the user is looking at. Web resumes within the same distance (strategy-web.tsx).
const AT_END_OFFSET_PX = 1;
// A disclosure settles after this many frames without an item size change.
const DISCLOSURE_QUIET_FRAMES = 2;
const BOTTOM_ANCHOR_TRANSPORT_BEHAVIOR = Object.freeze({
  verificationDelayFrames: 2,
  verificationRetryMode: "recheck" as const,
});

type RowLayoutSyncRegistry = Map<string, () => void>;

// A disclosure toggle changes a row from the row's own state, so LegendList's container does not
// re-render and would learn the new height from onLayout a task later, a frame after the change
// painted. The row's measurement trigger, called next to the toggle, batches the measurement and
// the corrected positions into the toggle's own commit.
function RowLayoutSync(props: {
  rowId: string;
  registry: RowLayoutSyncRegistry;
  children: ReactNode;
}) {
  const { rowId, registry } = props;
  const syncLayout = useSyncLayout();
  useLayoutEffect(() => {
    registry.set(rowId, syncLayout);
    return () => {
      if (registry.get(rowId) === syncLayout) {
        registry.delete(rowId);
      }
    };
  }, [registry, rowId, syncLayout]);
  return props.children;
}

function distanceFromEnd(input: {
  offsetY: number;
  contentHeight: number;
  viewportHeight: number;
}): number {
  return Math.max(0, input.contentHeight - input.viewportHeight - input.offsetY);
}
const viewportStyle: ViewStyle = { flex: 1 };
const initialFillStyle: ViewStyle = {
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  alignItems: "center",
  justifyContent: "center",
};

function keyExtractor(item: { id: string }): string {
  return item.id;
}

function InitialDrawDistanceExpansion({ schedule }: { schedule: () => () => void }) {
  const isSidebarActive = useIsMobilePanelActive("agent-list");
  useLayoutEffect(() => {
    if (!isSidebarActive) return schedule();
  }, [schedule, isSidebarActive]);
  return null;
}

const MAX_MEASURED_ROW_HEIGHT_CACHE = 512;
const measuredRowHeightCache = new Map<string, number>();

function rememberMeasuredRowHeight(agentId: string, rowId: string, size: number): void {
  if (!Number.isFinite(size) || size <= 0) return;
  const key = `${agentId}:${rowId}`;
  measuredRowHeightCache.delete(key);
  if (measuredRowHeightCache.size >= MAX_MEASURED_ROW_HEIGHT_CACHE) {
    const oldest = measuredRowHeightCache.keys().next().value;
    if (oldest !== undefined) measuredRowHeightCache.delete(oldest);
  }
  measuredRowHeightCache.set(key, size);
}

/**
 * Fast content-based height heuristic for initial LegendList layout so large assistant messages
 * do not default to 100px (which otherwise causes LegendList to mount 15-25 rich Markdown rows
 * simultaneously before firing `onReady`).
 */
function estimateInitialStreamItemHeight(item: StreamItem): number {
  switch (item.kind) {
    case "assistant_message": {
      const text = item.text;
      const len = text.length;
      if (len === 0) return 44;
      let newlines = 0;
      let fenceMarkers = 0;
      let tableRows = 0;
      for (let i = 0; i < len; i += 1) {
        const ch = text.charCodeAt(i);
        if (ch === 10) {
          newlines += 1;
          if (i + 1 < len && text.charCodeAt(i + 1) === 124) tableRows += 1;
        } else if (
          ch === 96 &&
          i + 2 < len &&
          text.charCodeAt(i + 1) === 96 &&
          text.charCodeAt(i + 2) === 96
        ) {
          fenceMarkers += 1;
          i += 2;
        }
      }
      const wrappedLines = Math.ceil(len / 46);
      const effectiveLines = Math.max(newlines + 1, wrappedLines);
      const fenceBlocks = Math.floor(fenceMarkers / 2);
      const estimate = 36 + effectiveLines * 22 + fenceBlocks * 44 + tableRows * 18;
      return Math.max(48, Math.min(2800, estimate));
    }
    case "user_message": {
      const len = item.text.length;
      return Math.max(52, Math.min(320, 44 + Math.ceil(len / 38) * 22));
    }
    case "thought":
      return 42;
    case "tool_call":
      return 48;
    case "turn_summary":
      return 36;
    case "todo_list":
      return 56 + Math.min(item.items.length, 6) * 24;
    case "notification":
      return 56;
    case "compaction":
      return 44;
    case "plugin":
      return 72;
  }
}

function NativeStreamViewport(props: StreamRenderInput & { strategy: StreamStrategy }) {
  const {
    agentId,
    segments,
    historyRowRevision,
    liveHeadRowRevision,
    boundary,
    renderers,
    listEmptyComponent,
    viewportRef,
    routeBottomAnchorRequest,
    isAuthoritativeHistoryReady,
    isInitialHistoryLoading,
    revealInitialHistory,
    onListPlaced,
    onNearBottomChange,
    stickyAnchors,
    stickyStore,
    onNearHistoryStart,
    isLoadingOlderHistory,
    hasOlderHistory,
    olderHistoryProgressKey,
    scrollEnabled,
    listStyle,
    baseListContentContainerStyle,
    strategy,
  } = props;
  const isActive = useRetainedPanelActive();
  // Mount visible rows plus a small cushion first; expand to the full fling buffer right after placement.
  const [drawDistance, setDrawDistance] = useState(() =>
    Math.min(
      Dimensions.get("window").height,
      INITIAL_NATIVE_STREAM_DRAW_DISTANCE,
      NATIVE_STREAM_DRAW_DISTANCE,
    ),
  );
  const [drawDistanceExpansion] = useState(() =>
    createInitialDrawDistanceExpansion(
      { requestFrame: requestAnimationFrame, cancelFrame: cancelAnimationFrame },
      () => {
        setTimeout(() => setDrawDistance(NATIVE_STREAM_DRAW_DISTANCE), 0);
      },
    ),
  );
  const { t } = useTranslation();
  const { renderHistoryMountedRow, renderLiveHeadRow, renderLiveAuxiliary } = renderers;
  const listRef = useRef<LegendListRef>(null);
  // LegendList places the rows once, behind a hidden reveal, when the list mounts.
  const [isListPlaced, setIsListPlaced] = useState(false);
  const isListPlacedRef = useRef(isListPlaced);
  isListPlacedRef.current = isListPlaced;
  const streamViewportMetricsRef = useRef({
    containerKey: "native-virtualized",
    contentHeight: 0,
    viewportWidth: 0,
    viewportHeight: 0,
    offsetY: 0,
    viewportMeasuredForKey: null as string | null,
    contentMeasuredForKey: null as string | null,
  });
  const scrollOffsetYRef = useRef(0);
  const isUserScrollActiveRef = useRef(false);
  const scrollKeyboardDismiss = useScrollKeyboardDismiss();
  const userScrollEndFrameIdRef = useRef<number | null>(null);
  const isReleasedAtEndRef = useRef(false);
  const programmaticScrollEventBudgetRef = useRef(0);
  const historyStartReadyRef = useRef(false);
  const historyStartSettleSchedulerRef = useRef<HistoryStartSettleScheduler | null>(null);

  const historyItems = useMemo(() => {
    if (segments.historyVirtualized.length === 0) {
      return segments.historyMounted;
    }
    return [...segments.historyVirtualized, ...segments.historyMounted];
  }, [segments.historyMounted, segments.historyVirtualized]);
  const historyRows = useRevisedHistoryRows(historyItems, historyRowRevision);
  // Live rows are the tail of the list, so a row that finishes keeps its id, container and measured
  // size when it moves into history. A fresh identity per live-head change re-renders every live
  // row, which is how they pick up neighbour and expansion changes (`liveHeadRowRevision`).
  const liveRows = useMemo(() => {
    void liveHeadRowRevision;
    return segments.liveHead.map((item) => ({ ...item }));
  }, [segments.liveHead, liveHeadRowRevision]);
  const liveRowIds = useMemo(() => new Set(liveRows.map((item) => item.id)), [liveRows]);
  const [newRowEstimates] = useState(() => createNewRowEstimates<StreamItem>());
  const rows = useMemo(() => {
    const nextRows = [...historyRows, ...liveRows];
    newRowEstimates.noteRows(nextRows);
    return nextRows;
  }, [newRowEstimates, historyRows, liveRows]);
  const getEstimatedItemSize = useStableEvent((item: StreamItem) => {
    const newEstimate = newRowEstimates.estimate(item);
    if (newEstimate !== undefined) return newEstimate;
    const cached = measuredRowHeightCache.get(`${agentId}:${item.id}`);
    if (cached !== undefined) return cached;
    return estimateInitialStreamItemHeight(item);
  });
  const getHistoryStartPaginationInput = useStableEvent((): HistoryStartPaginationInput => {
    const metrics = streamViewportMetricsRef.current;
    const hasMeasuredViewport = isNativeStreamMeasured({
      containerKey: metrics.containerKey,
      viewportMeasuredForKey: metrics.viewportMeasuredForKey,
      contentMeasuredForKey: metrics.contentMeasuredForKey,
      rowCount: rows.length,
    });
    const geometry = nativeHistoryStartGeometry({
      contentHeight: metrics.contentHeight,
      viewportHeight: metrics.viewportHeight,
      offsetY: metrics.offsetY,
      topOverlayInset,
    });
    return {
      ...geometry,
      hasOlderHistory,
      isLoadingOlderHistory,
      // Reveal an already-filled measured viewport immediately; keep waiting on
      // rAF before auto-fetching older pages on underfilled views.
      isReady:
        isActive &&
        isAuthoritativeHistoryReady &&
        (historyStartReadyRef.current || !geometry.isUnderfilled) &&
        hasMeasuredViewport,
      progressKey: olderHistoryProgressKey,
    };
  });
  const { state: historyStartPaginationState, controller: historyStartPagination } =
    useHistoryStartPagination({
      initiallyVisible: !isInitialHistoryLoading,
      read: getHistoryStartPaginationInput,
      load: async () => onNearHistoryStart(),
      scheduleSettle: () => scheduleHistoryStartSettle(),
    });
  const evaluateHistoryStart = useStableEvent(() => historyStartPagination.update());
  const disposeHistoryStart = useStableEvent(() => historyStartPagination.dispose());
  const isHistoryStartSettling = useStableEvent(
    () => historyStartPagination.state.status === "settling",
  );
  const finishInitialFill = useStableEvent(() => historyStartPagination.reveal());
  const retryHistoryStart = useStableEvent(() => historyStartPagination.rearm());
  const scheduleHistoryStartSettle = useStableEvent(() => {
    let scheduler = historyStartSettleSchedulerRef.current;
    if (!scheduler) {
      scheduler = createHistoryStartSettleScheduler({
        settleFrames: HISTORY_START_SETTLE_FRAMES,
        requestFrame: requestAnimationFrame,
        cancelFrame: cancelAnimationFrame,
        isSettling: () => isHistoryStartSettling(),
        isLoading: () => getHistoryStartPaginationInput().isLoadingOlderHistory,
        onSettle: () => historyStartPagination.settle(),
      });
      historyStartSettleSchedulerRef.current = scheduler;
    }
    scheduler.schedule();
  });

  const clearPendingUserScrollEnd = useCallback(() => {
    if (userScrollEndFrameIdRef.current !== null) {
      cancelAnimationFrame(userScrollEndFrameIdRef.current);
      userScrollEndFrameIdRef.current = null;
    }
  }, []);

  const getBottomAnchorTransportBehavior = useCallback(() => BOTTOM_ANCHOR_TRANSPORT_BEHAVIOR, []);

  const publishStickyPromptFrame = useStableEvent(() => {
    if (!stickyStore || !isActive) {
      return;
    }
    const metrics = streamViewportMetricsRef.current;
    stickyStore.setFrame(
      resolveNativeStickyPromptFrame({
        anchors: stickyAnchors,
        stickyStore,
        isViewportVisible: historyStartPaginationState.visible,
        isListPlaced: isListPlacedRef.current,
        listState: listRef.current?.getState(),
        contentHeight: metrics.contentHeight,
        viewportHeight: metrics.viewportHeight,
        offsetY: metrics.offsetY,
      }),
    );
  });

  useEffect(() => {
    if (!stickyStore) {
      return;
    }
    const unsubscribeHeight = stickyStore.subscribeHeight(publishStickyPromptFrame);
    const unsubscribeInlineMetrics = stickyStore.subscribeInlineMetrics(publishStickyPromptFrame);
    return () => {
      unsubscribeHeight();
      unsubscribeInlineMetrics();
    };
  }, [publishStickyPromptFrame, stickyStore]);

  const scrollToBottom = useCallback(
    (animated: boolean) => {
      programmaticScrollEventBudgetRef.current = 3;
      const metrics = streamViewportMetricsRef.current;
      // The native scroll view finds its end from the content it has mounted, and the end pin holds
      // it from there. LegendList's own scrollToEnd keeps re-aiming at the end its JS sizes predict
      // until it lands, which runs ahead of the mount and scrolls the end out of view.
      const list = listRef.current;
      list?.cancelScroll();
      // The scroll component is `EndPinnedScrollView`, a ScrollView.
      (list?.getNativeScrollRef() as ScrollView | undefined)?.scrollToEnd({
        animated:
          animated &&
          shouldAnimateNativeScrollToBottom({
            distanceFromEnd: distanceFromEnd(metrics),
            viewportHeight: metrics.viewportHeight,
            drawDistance: NATIVE_STREAM_DRAW_DISTANCE,
          }),
      });
      const endOffsetY = Math.max(0, metrics.contentHeight - metrics.viewportHeight);
      scrollOffsetYRef.current = endOffsetY;
      streamViewportMetricsRef.current = { ...metrics, offsetY: endOffsetY };
      onNearBottomChange(true);
      publishStickyPromptFrame();
    },
    [onNearBottomChange, publishStickyPromptFrame],
  );

  const bottomAnchorController = useBottomAnchorController({
    agentId,
    routeRequest: routeBottomAnchorRequest,
    isAuthoritativeHistoryReady,
    renderStrategy: "legend-stream",
    getTransportBehavior: getBottomAnchorTransportBehavior,
    getMeasurementState: () => streamViewportMetricsRef.current,
    isNearBottom: () => {
      const metrics = streamViewportMetricsRef.current;
      return isNearBottomForStreamRenderStrategy({
        strategy,
        offsetY: metrics.offsetY,
        threshold: 32,
        contentHeight: metrics.contentHeight,
        viewportHeight: metrics.viewportHeight,
      });
    },
    scrollToBottom,
  });

  const [rowLayoutSyncRegistry] = useState<RowLayoutSyncRegistry>(() => new Map());
  const isAtEnd = useStableEvent(
    () => distanceFromEnd(streamViewportMetricsRef.current) <= AT_END_OFFSET_PX,
  );
  // A hold on the content end mounts the end pin while detached (`holdRow`). The release reads the
  // tracked distance instead of the offset: the content size reaches JS before the pin's scroll does.
  const [endHold, setEndHold] = useState<{ rowId: string; distance: EndHoldDistance } | null>(null);
  const releaseDisclosure = useStableEvent(() => {
    setEndHold(null);
    bottomAnchorController.releaseDisclosure({
      isAtEnd: endHold ? endHold.distance.current() <= AT_END_OFFSET_PX : isAtEnd(),
    });
  });
  const [disclosureHold] = useState(() =>
    createNativeDisclosureHold({
      quietFrames: DISCLOSURE_QUIET_FRAMES,
      requestFrame: requestAnimationFrame,
      cancelFrame: cancelAnimationFrame,
      onRelease: releaseDisclosure,
    }),
  );
  const cancelDisclosureHold = useStableEvent(() => {
    disclosureHold.cancel();
    setEndHold(null);
  });
  useEffect(() => () => cancelDisclosureHold(), [cancelDisclosureHold]);
  // The hold detaches the controller in the same event as `apply`, so the toggle's commit already
  // has end following off and LegendList anchoring on the held row, or on the row below it for a
  // trigger on the row's bottom edge. The row's measurement trigger makes that same commit carry
  // the row's new height. While following, a bottom trigger keeps following: the end pin holds the
  // content end, and with it the bottom of the row, in the frame the new height mounts.
  // The last row's bottom is the content end, which LegendList cannot anchor. The end pin can, from
  // any offset, but only once it is mounted: a pin that mounts with the new height anchors nothing.
  // So the toggle lands a frame after the pin's commit, whose mount runs before the frame's timers.
  const latestDisclosureAnchor = useStableEvent(
    (rowId: string, triggerEdge: DisclosureTriggerEdge) =>
      disclosureAnchor(rows, rowId, triggerEdge),
  );
  const holdRow = useStableEvent(
    (rowId: string, apply: () => void, triggerEdge: DisclosureTriggerEdge) => {
      const applyAndMeasure = () => {
        apply();
        rowLayoutSyncRegistry.get(rowId)?.();
      };
      if (triggerEdge === "bottom" && bottomAnchorController.mode === "sticky-bottom") {
        applyAndMeasure();
        return;
      }
      const anchor = disclosureAnchor(rows, rowId, triggerEdge);
      bottomAnchorController.holdForDisclosure();
      if (anchor.kind === "row" || !isListPlacedRef.current) {
        setEndHold(null);
        disclosureHold.hold(anchor);
        applyAndMeasure();
        return;
      }
      setEndHold({
        rowId,
        distance: createEndHoldDistance(distanceFromEnd(streamViewportMetricsRef.current)),
      });
      disclosureHold.holdNextFrame(
        () => latestDisclosureAnchor(rowId, triggerEdge),
        (latestAnchor) => {
          if (latestAnchor.kind === "row") setEndHold(null);
          applyAndMeasure();
        },
      );
    },
  );
  const handleItemSizeChanged = useStableEvent(
    (info: { size: number; previous: number; itemKey: string; itemData: StreamItem }) => {
      rememberMeasuredRowHeight(agentId, info.itemData.id, info.size);
      newRowEstimates.noteMeasured(info.itemData, info.size);
      disclosureHold.noteItemSizeChanged();
    },
  );
  const shouldRestorePosition = useStableEvent((item: StreamItem) => {
    const anchorRowId = disclosureHold.anchorRowId();
    return anchorRowId === null || item.id === anchorRowId;
  });
  // One owner keeps the scroll offset at any moment:
  // - Before the list has placed its rows for the agent: LegendList's initial scroll to the end. It
  //   keeps the rows hidden until they are measured and in place, so neither the pin nor the
  //   controller acts; the content does not count as measured yet (`handleContentSizeChange`).
  // - Following the end: the end pin. Rows added, rows resized and footer changes never scroll from
  //   JS; the pin holds the end in the frame the change mounts. The controller scrolls only for a
  //   viewport resize (the composer growing or shrinking), which the pin cannot see, and for an
  //   explicit jump, and both go to the native end (`scrollToBottom`). The keyboard does not resize
  //   the viewport: it translates the list with the composer. LegendList's end keeping stays off: it
  //   scrolls to the end its JS sizes predict, which runs ahead of the native mount, so it lands
  //   short of the real end and the controller reads that as the user scrolling away.
  // - A disclosure hold: the held row. The hold detaches the controller, which removes the pin, and
  //   LegendList keeps only the held row in place, or the row below it when the trigger sits on the
  //   held row's bottom edge. A bottom-edge hold while following leaves the end pin in charge, and
  //   one on the last row mounts the pin for the hold: the row's bottom is the content end.
  // - A user scroll: the finger. The controller detaches for the gesture, so streamed lines grow below
  //   the rows the user is dragging, and resumes following if the gesture ends at the end.
  // - Detached: the visible rows. LegendList keeps the first visible row in place, so history loading
  //   above or rows growing below leave what the user is reading where it is.
  const isFollowingEnd = bottomAnchorController.mode === "sticky-bottom";
  // An end hold pins the end only while its row's bottom is the end. A reply landing below the row
  // drops the pin in the commit that mounts the reply, so the reply grows below the held row.
  const isEndHeld =
    endHold !== null && disclosureAnchor(rows, endHold.rowId, "bottom").kind === "end";
  const isEndPinned = isFollowingEnd || isEndHeld;
  const pinsEnd = isEndPinned && isListPlaced;
  const maintainVisibleContentPosition = useMemo(
    () => (isEndPinned ? false : { data: true, size: true, shouldRestorePosition }),
    [isEndPinned, shouldRestorePosition],
  );
  // A new identity re-renders LegendList's scroll component, which is how the pin follows the mode.
  const renderScrollComponent = useCallback(
    (scrollProps: ScrollViewProps) => <EndPinnedScrollView {...scrollProps} pinEnd={pinsEnd} />,
    [pinsEnd],
  );
  const topOverlayInset = useStreamTopOverlayInset();
  // No keyboard inset: one committed after the keyboard settles moves every row when the end pin is
  // not holding the offset (docs/agent-stream-disclosure.md).
  const listContentContainerStyle = useMemo(
    () => [baseListContentContainerStyle, { paddingTop: topOverlayInset }],
    [baseListContentContainerStyle, topOverlayInset],
  );

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      historyStartReadyRef.current = true;
      evaluateHistoryStart();
    });
    return () => {
      cancelAnimationFrame(frame);
      clearPendingUserScrollEnd();
      disposeHistoryStart();
      historyStartSettleSchedulerRef.current?.cancel();
      historyStartSettleSchedulerRef.current = null;
    };
  }, [clearPendingUserScrollEnd, disposeHistoryStart, evaluateHistoryStart]);

  const scrollToMessage = useStableEvent((messageId: string) => {
    const row = rows.find((item) => getStreamItemMessageId(item) === messageId);
    if (!row) return;
    cancelDisclosureHold();
    bottomAnchorController.detachByUser();
    void listRef.current?.scrollToKey({
      key: row.id,
      animated: true,
      viewPosition: 0,
      viewOffset: topOverlayInset + 12,
    });
  });

  useEffect(() => {
    const handle: StreamViewportHandle = {
      scrollToBottom: (reason = "jump-to-bottom") => {
        bottomAnchorController.requestLocalAnchor({
          agentId,
          reason,
        });
      },
      prepareForViewportChange: () => {
        bottomAnchorController.prepareForStickyViewportChange();
      },
      holdRow,
      scrollToMessage,
    };
    viewportRef.current = handle;
    return () => {
      if (viewportRef.current === handle) {
        viewportRef.current = null;
      }
    };
  }, [agentId, bottomAnchorController, holdRow, scrollToMessage, viewportRef]);

  // The scroll-to-bottom button shows whenever following would not resume on its own. A detached
  // list resumes only from the end, so the button shows anywhere short of it. While following, the
  // offset can trail content growth for a frame, so the controller's wider threshold keeps the
  // button from flashing.
  const publishNearBottom = useStableEvent(() => {
    const metrics = streamViewportMetricsRef.current;
    onNearBottomChange(
      bottomAnchorController.mode === "detached"
        ? distanceFromEnd(metrics) <= AT_END_OFFSET_PX
        : isNearBottomForStreamRenderStrategy({
            strategy,
            offsetY: metrics.offsetY,
            threshold: 32,
            contentHeight: metrics.contentHeight,
            viewportHeight: metrics.viewportHeight,
          }),
    );
  });

  // Following starts and stops without a scroll, for example when a disclosure hold begins short of
  // the end, and the button follows it.
  useEffect(() => {
    publishNearBottom();
  }, [isFollowingEnd, publishNearBottom]);

  const isScrollEventNearBottom = useStableEvent(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      return isNearBottomForStreamRenderStrategy({
        strategy,
        offsetY: contentOffset.y,
        threshold: 32,
        contentHeight: contentSize.height,
        viewportHeight: layoutMeasurement.height,
      });
    },
  );

  const isScrollEventAtEnd = useStableEvent((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    return (
      distanceFromEnd({
        offsetY: contentOffset.y,
        contentHeight: contentSize.height,
        viewportHeight: layoutMeasurement.height,
      }) <= AT_END_OFFSET_PX
    );
  });

  const handleScroll = useStableEvent((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const previousOffsetY = scrollOffsetYRef.current;
    scrollOffsetYRef.current = contentOffset.y;
    scrollKeyboardDismiss.onScroll(event);

    streamViewportMetricsRef.current = {
      contentHeight: Math.max(0, contentSize.height),
      viewportWidth: Math.max(0, layoutMeasurement.width),
      viewportHeight: Math.max(0, layoutMeasurement.height),
      containerKey: "native-virtualized",
      offsetY: contentOffset.y,
      viewportMeasuredForKey: "native-virtualized",
      contentMeasuredForKey: "native-virtualized",
    };

    const nearBottom = isScrollEventNearBottom(event);
    publishNearBottom();
    publishStickyPromptFrame();

    evaluateHistoryStart();

    if (
      !isUserScrollActiveRef.current &&
      programmaticScrollEventBudgetRef.current > 0 &&
      distanceFromEnd({
        offsetY: contentOffset.y,
        contentHeight: contentSize.height,
        viewportHeight: layoutMeasurement.height,
      }) <= 8
    ) {
      programmaticScrollEventBudgetRef.current -= 1;
    } else {
      programmaticScrollEventBudgetRef.current = 0;
      bottomAnchorController.handleScrollNearBottomChange({
        nextIsNearBottom: nearBottom,
        scrollDelta: contentOffset.y - previousOffsetY,
      });
    }
  });

  const handleScrollBeginDrag = useStableEvent((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    finishInitialFill();
    clearPendingUserScrollEnd();
    isUserScrollActiveRef.current = true;
    scrollKeyboardDismiss.onScrollBeginDrag(event);
    // The gesture takes the viewport from a disclosure hold. Size changes from a streaming row can
    // keep the hold's quiet frames from ever passing, and a held row that scrolls away would leave
    // no row LegendList may anchor a history page on. The gesture's end decides following.
    cancelDisclosureHold();
    bottomAnchorController.beginUserScroll();
    historyStartPagination.rearm();
    // The reserve follows the gesture. Expanding the buffer here shifted the measured
    // content and returned the viewport to the end during an Android fling.
    drawDistanceExpansion.pauseForScroll();
  });

  useEffect(() => {
    if (revealInitialHistory) finishInitialFill();
  }, [finishInitialFill, revealInitialHistory]);

  // A gesture ends at the end when the finger lifts at or past it, or when its momentum stops there.
  // A release past the end bounces back to it on iOS, and lines that land during the bounce scroll
  // in as they do while following. Momentum stopping short of the end, or output that arrived below
  // the viewport before the decision, leaves the list detached.
  // Drag end is deferred a frame so momentum can take ownership.
  const handleScrollEndDrag = useStableEvent((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollKeyboardDismiss.onScrollEndDrag(event);
    isReleasedAtEndRef.current = isScrollEventAtEnd(event);

    clearPendingUserScrollEnd();
    userScrollEndFrameIdRef.current = requestAnimationFrame(() => {
      userScrollEndFrameIdRef.current = null;
      isUserScrollActiveRef.current = false;
      bottomAnchorController.endUserScroll({
        isAtEnd: isReleasedAtEndRef.current || isAtEnd(),
      });
      drawDistanceExpansion.resumeAfterScroll();
    });
  });

  const handleMomentumScrollBegin = useStableEvent(() => {
    clearPendingUserScrollEnd();
  });

  const handleMomentumScrollEnd = useStableEvent(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      // Android can emit momentum-end after a programmatic anchor correction.
      // Only momentum that still owns the user gesture may settle scroll intent.
      if (!isUserScrollActiveRef.current) {
        return;
      }
      clearPendingUserScrollEnd();
      isUserScrollActiveRef.current = false;
      bottomAnchorController.endUserScroll({
        isAtEnd: isReleasedAtEndRef.current || isScrollEventAtEnd(event),
      });
      drawDistanceExpansion.resumeAfterScroll();
    },
  );

  const handleListLayout = useStableEvent((event: LayoutChangeEvent) => {
    const previousViewportWidth = streamViewportMetricsRef.current.viewportWidth;
    const previousViewportHeight = streamViewportMetricsRef.current.viewportHeight;
    const viewportWidth = Math.max(0, event.nativeEvent.layout.width);
    const viewportHeight = Math.max(0, event.nativeEvent.layout.height);
    streamViewportMetricsRef.current = {
      ...streamViewportMetricsRef.current,
      containerKey: "native-virtualized",
      viewportWidth,
      viewportHeight,
      viewportMeasuredForKey: "native-virtualized",
    };
    bottomAnchorController.handleViewportMetricsChange({
      previousViewportWidth,
      viewportWidth,
      previousViewportHeight,
      viewportHeight,
    });
    publishStickyPromptFrame();
    evaluateHistoryStart();
  });

  const handleContentSizeChange = useStableEvent((_width: number, height: number) => {
    const nextContentHeight = Math.max(0, height);
    streamViewportMetricsRef.current = {
      ...streamViewportMetricsRef.current,
      containerKey: "native-virtualized",
      contentHeight: nextContentHeight,
      contentMeasuredForKey: isListPlacedRef.current ? "native-virtualized" : null,
    };
    endHold?.distance.noteContentSize(streamViewportMetricsRef.current);
    bottomAnchorController.handleContentSizeChange();
    // Content growing below a detached viewport moves the end away without a scroll event.
    if (
      bottomAnchorController.mode === "detached" &&
      streamViewportMetricsRef.current.viewportHeight > 0
    ) {
      publishNearBottom();
    }
    publishStickyPromptFrame();
    evaluateHistoryStart();
    if (isHistoryStartSettling()) {
      scheduleHistoryStartSettle();
    }
  });

  const handleListPlaced = useStableEvent(() => {
    isListPlacedRef.current = true;
    setIsListPlaced(true);
    onListPlaced?.();
    getHostRuntimeStore().notifyInitialWorkspacePainted();
    streamViewportMetricsRef.current = {
      ...streamViewportMetricsRef.current,
      contentMeasuredForKey: "native-virtualized",
    };
    bottomAnchorController.handleContentSizeChange();
    publishStickyPromptFrame();
    evaluateHistoryStart();
  });

  useEffect(() => {
    publishStickyPromptFrame();
  }, [
    historyStartPaginationState.visible,
    isActive,
    isListPlaced,
    publishStickyPromptFrame,
    rows,
    stickyAnchors,
  ]);

  useEffect(() => {
    evaluateHistoryStart();
    if (isHistoryStartSettling()) {
      scheduleHistoryStartSettle();
    }
  }, [
    evaluateHistoryStart,
    hasOlderHistory,
    isActive,
    isAuthoritativeHistoryReady,
    isLoadingOlderHistory,
    olderHistoryProgressKey,
    scheduleHistoryStartSettle,
    isHistoryStartSettling,
  ]);

  // LegendList re-renders a mounted row only when its item or `extraData` changes, not when
  // renderItem does. Item identity carries content and display changes (`useRevisedHistoryRows`);
  // `extraData` carries the history renderer, whose identity changes with the history layout (a
  // reply gaining its completed footer when the next prompt arrives) and keeps its row's item.
  // StreamRow's memo limits that pass to the rows whose layout item changed.
  const renderItem = useStableEvent(
    ({ item, index }: LegendListRenderItemProps<StreamItem>): ReactElement => {
      return (
        <RowLayoutSync rowId={item.id} registry={rowLayoutSyncRegistry}>
          {liveRowIds.has(item.id)
            ? renderLiveHeadRow(item, index - historyRows.length, segments.liveHead)
            : renderHistoryMountedRow(item, index, historyItems)}
        </RowLayoutSync>
      );
    },
  );

  const liveAuxiliaryContent = useMemo(() => {
    const liveAuxiliary = renderLiveAuxiliary();
    if (!liveAuxiliary) {
      if (liveRows.length === 0 && !boundary.hasMountedHistory && !boundary.hasVirtualizedHistory) {
        return (listEmptyComponent ?? null) as ReactElement | null;
      }
      return null;
    }
    return <View>{liveAuxiliary}</View>;
  }, [boundary, listEmptyComponent, liveRows.length, renderLiveAuxiliary]);

  const historyStartContent = useMemo(() => {
    const isLoadingOperation = isHistoryStartLoadingOperation(historyStartPaginationState);
    return (
      <View style={historyStartSlotStyle} testID="older-history-slot">
        {isLoadingOperation && (
          <View testID="load-older-history-spinner">
            <ThemedLoadingSpinner size="small" uniProps={foregroundMutedColorMapping} />
          </View>
        )}
        {!isLoadingOperation &&
          historyStartPaginationState.status === "failed" &&
          hasOlderHistory && (
            <Button variant="ghost" size="sm" onPress={retryHistoryStart}>
              {t("paneFind.retry")}
            </Button>
          )}
      </View>
    );
  }, [historyStartPaginationState, hasOlderHistory, retryHistoryStart, t]);

  // The launch splash stays up until the visible conversation has placed its rows. A hidden first
  // fill means the cache had no history, so it waits on the host and shows its own loading state.
  useNativeSplashHold(isActive && !isListPlaced);
  const canExpandDrawDistance =
    drawDistance < NATIVE_STREAM_DRAW_DISTANCE &&
    isActive &&
    isListPlaced &&
    historyStartPaginationState.visible;
  return (
    <View style={viewportStyle}>
      <LegendList<StreamItem>
        ref={listRef}
        data={rows}
        renderItem={renderItem}
        extraData={renderHistoryMountedRow}
        keyExtractor={keyExtractor}
        testID="agent-chat-scroll"
        nativeID="agent-chat-scroll-native-virtualized"
        ListHeaderComponent={historyStartContent}
        ListFooterComponent={liveAuxiliaryContent ?? undefined}
        contentContainerStyle={listContentContainerStyle}
        automaticallyAdjustContentInsets={false}
        automaticallyAdjustsScrollIndicatorInsets={false}
        contentInsetAdjustmentBehavior="never"
        style={[listStyle, { opacity: historyStartPaginationState.visible ? 1 : 0 }]}
        onLayout={handleListLayout}
        onScroll={handleScroll}
        onScrollBeginDrag={handleScrollBeginDrag}
        onScrollEndDrag={handleScrollEndDrag}
        onMomentumScrollBegin={handleMomentumScrollBegin}
        onMomentumScrollEnd={handleMomentumScrollEnd}
        scrollEventThrottle={16}
        onContentSizeChange={handleContentSizeChange}
        onItemSizeChanged={handleItemSizeChanged}
        onReady={handleListPlaced}
        maintainVisibleContentPosition={maintainVisibleContentPosition}
        renderScrollComponent={renderScrollComponent}
        recycleItems={false}
        alignItemsAtEnd
        initialScrollAtEnd
        drawDistance={drawDistance}
        getEstimatedItemSize={getEstimatedItemSize}
        scrollEnabled={scrollEnabled}
        showsVerticalScrollIndicator
      />
      {canExpandDrawDistance ? (
        <InitialDrawDistanceExpansion schedule={drawDistanceExpansion.schedule} />
      ) : null}
      {!historyStartPaginationState.visible ? (
        <View pointerEvents="none" style={initialFillStyle}>
          <LoadingState testID="agent-initial-fill" title={t("agentPanel.states.loadingHistory")} />
        </View>
      ) : null}
    </View>
  );
}

export function createNativeStreamStrategy(): StreamStrategy {
  const strategy = createStreamStrategy({
    render: (renderInput) => <NativeStreamViewport {...renderInput} strategy={strategy} />,
    orderTailReverse: false,
    orderHeadReverse: false,
    assistantTurnTraversalStep: -1,
    edgeSlot: "footer",
    historyLiveBoundaryEdge: "last",
    liveHeadHistoryBoundaryEdge: "first",
    frameChildOrder: "content-then-footer",
    bottomAnchorTransportBehavior: BOTTOM_ANCHOR_TRANSPORT_BEHAVIOR,
    disableParentScrollOnInlineDetailsExpansion: false,
    anchorBottomOnContentSizeChange: false,
    animateManualScrollToBottom: true,
    useVirtualizedList: true,
    isNearBottom: (input) => distanceFromEnd(input) <= input.threshold,
    getBottomOffset: (metrics) => Math.max(0, metrics.contentHeight - metrics.viewportHeight),
  });
  return strategy;
}
