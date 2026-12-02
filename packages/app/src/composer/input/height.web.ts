import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import type { TextStyle } from "react-native";
import type { ComposerHeightResult } from "./height.types";

interface ComposerHeightArgs {
  getText: () => string;
  textareaRef: RefObject<HTMLElement | null>;
  minRows?: number;
  maxRows: number;
  onRenderedLinesChange?: (lines: number) => void;
  presentationKey?: boolean;
}

interface MeasuredComposerHeight {
  height: number;
  minHeight: number;
  maxHeight: number;
  scrollEnabled: boolean;
}

const COPIED_STYLES = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontVariant",
  "lineHeight",
  "letterSpacing",
  "wordSpacing",
  "textTransform",
  "textIndent",
  "whiteSpace",
  "wordWrap",
  "overflowWrap",
  "wordBreak",
  "tabSize",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
] as const;

export function useComposerHeight({
  getText,
  textareaRef,
  minRows = 1,
  maxRows,
  onRenderedLinesChange,
  presentationKey,
}: ComposerHeightArgs): ComposerHeightResult {
  const [measured, setMeasured] = useState<MeasuredComposerHeight | null>(null);
  const measuredRef = useRef<MeasuredComposerHeight | null>(null);
  const paramsRef = useRef({ getText, minRows, maxRows, onRenderedLinesChange });
  paramsRef.current = { getText, minRows, maxRows, onRenderedLinesChange };
  const mirrorRef = useRef<HTMLTextAreaElement | null>(null);

  const commitMeasured = useCallback((next: MeasuredComposerHeight) => {
    const previous = measuredRef.current;
    if (
      previous &&
      Math.abs(previous.height - next.height) < 1 &&
      Math.abs(previous.minHeight - next.minHeight) < 1 &&
      Math.abs(previous.maxHeight - next.maxHeight) < 1 &&
      previous.scrollEnabled === next.scrollEnabled
    ) {
      return;
    }
    measuredRef.current = next;
    setMeasured(next);
  }, []);

  const measure = useCallback(
    (text: string): boolean => {
      const mirror = mirrorRef.current;
      const source = textareaRef.current;
      if (!mirror || !source || typeof window === "undefined") return false;
      const sourceWidth = source.clientWidth;
      if (sourceWidth <= 0) return false;

      const computedStyle = window.getComputedStyle(source);
      for (const property of COPIED_STYLES) {
        mirror.style[property] = computedStyle[property];
      }
      mirror.style.width = `${sourceWidth}px`;
      const padding =
        parseFloat(computedStyle.paddingTop) + parseFloat(computedStyle.paddingBottom);
      const parsedLineHeight = parseFloat(computedStyle.lineHeight);
      let lineHeight = parsedLineHeight;
      if (!(lineHeight > 0)) {
        mirror.value = "";
        lineHeight = Math.max(1, mirror.scrollHeight - padding);
      }
      mirror.value = text.endsWith("\n") ? `${text} ` : text;

      paramsRef.current.onRenderedLinesChange?.(
        Math.max(1, Math.round((mirror.scrollHeight - padding) / lineHeight)),
      );
      const minHeight = Math.ceil(lineHeight * paramsRef.current.minRows + padding);
      const maxHeight = Math.ceil(lineHeight * paramsRef.current.maxRows + padding);
      const height = Math.max(minHeight, Math.min(maxHeight, mirror.scrollHeight));
      const scrollEnabled = mirror.scrollHeight > maxHeight;
      commitMeasured({ height, minHeight, maxHeight, scrollEnabled });
      return true;
    },
    [commitMeasured, textareaRef],
  );

  useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    const mirror = document.createElement("textarea");
    mirror.setAttribute("aria-hidden", "true");
    mirror.setAttribute("tabindex", "-1");
    mirror.readOnly = true;
    mirror.rows = 1;
    Object.assign(mirror.style, {
      position: "absolute",
      top: "0",
      left: "0",
      visibility: "hidden",
      pointerEvents: "none",
      overflow: "hidden",
      border: "0",
      margin: "0",
      resize: "none",
      zIndex: "-1",
      boxSizing: "border-box",
    });
    document.body.appendChild(mirror);
    mirrorRef.current = mirror;
    measure(paramsRef.current.getText());
    return () => {
      mirror.remove();
      mirrorRef.current = null;
    };
  }, [measure]);

  useLayoutEffect(() => {
    measure(getText());
  }, [minRows, maxRows, getText, measure, presentationKey]);

  useEffect(() => {
    const source = textareaRef.current;
    if (!source || typeof ResizeObserver === "undefined") return;
    let previousWidth: number | undefined;
    const observer = new ResizeObserver(([entry]) => {
      // Hint padding changes the width text wraps at even when clientWidth stays fixed.
      const nextWidth = entry.contentRect.width;
      if (nextWidth === previousWidth) return;
      previousWidth = nextWidth;
      measure(paramsRef.current.getText());
    });
    observer.observe(source);
    return () => observer.disconnect();
  }, [measure, textareaRef, presentationKey]);

  const onTextChange = useCallback(
    (_previousText: string, nextText: string) => {
      measure(nextText);
    },
    [measure],
  );
  const reset = useCallback(() => {
    if (measure("")) return;
    const previous = measuredRef.current;
    if (!previous) return;
    commitMeasured({ ...previous, height: previous.minHeight, scrollEnabled: false });
  }, [commitMeasured, measure]);
  const style = useMemo(
    () =>
      measured
        ? ({
            height: measured.height,
            minHeight: measured.minHeight,
            maxHeight: measured.maxHeight,
            overflowY: measured.scrollEnabled ? "auto" : "hidden",
          } as TextStyle)
        : undefined,
    [measured],
  );

  return {
    mode: "measured",
    style,
    scrollEnabled: measured?.scrollEnabled ?? false,
    onTextChange,
    reset,
  };
}
