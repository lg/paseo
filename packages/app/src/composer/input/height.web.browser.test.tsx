import React, { useCallback, useMemo, useRef } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { useComposerHeight } from "./height.web";

const LINE_HEIGHT = 21;

interface HarnessApi {
  setText: (nextText: string) => void;
  reset: () => void;
  getScrollEnabled: () => boolean;
  getTextarea: () => HTMLTextAreaElement;
}

interface MountedHarness {
  root: Root;
  container: HTMLDivElement;
  getApi: () => HarnessApi;
  rerender: (maxRows: number, minRows?: number) => void;
}

const mountedHarnesses: MountedHarness[] = [];

function mountHeightHarness(initialMaxRows: number, initialMinRows = 1): MountedHarness {
  const container = document.createElement("div");
  container.style.width = "320px";
  document.body.appendChild(container);
  const root = createRoot(container);

  let latestApi: HarnessApi | null = null;
  const textRef = { current: "" };

  function Harness({ maxRows, minRows }: { maxRows: number; minRows: number }) {
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const getText = useCallback(() => textRef.current, []);
    const result = useComposerHeight({
      getText,
      textareaRef,
      minRows,
      maxRows,
    });
    const measured = result.mode === "measured" ? result : null;

    latestApi = {
      setText: (nextText: string) => {
        const prev = textRef.current;
        textRef.current = nextText;
        if (textareaRef.current) textareaRef.current.value = nextText;
        measured?.onTextChange(prev, nextText);
      },
      reset: () => {
        textRef.current = "";
        if (textareaRef.current) textareaRef.current.value = "";
        measured?.reset();
      },
      getScrollEnabled: () => result.scrollEnabled,
      getTextarea: () => {
        if (!textareaRef.current) throw new Error("Textarea not mounted");
        return textareaRef.current;
      },
    };

    const style = result.style as
      | {
          height?: number;
          minHeight?: number;
          maxHeight?: number;
          overflowY?: "auto" | "hidden";
        }
      | undefined;

    const textareaStyle = useMemo<React.CSSProperties>(
      () => ({
        width: "100%",
        padding: 0,
        border: 0,
        margin: 0,
        resize: "none",
        boxSizing: "border-box",
        fontSize: "15px",
        lineHeight: `${LINE_HEIGHT}px`,
        height: style?.height !== undefined ? `${style.height}px` : undefined,
        minHeight: style?.minHeight !== undefined ? `${style.minHeight}px` : undefined,
        maxHeight: style?.maxHeight !== undefined ? `${style.maxHeight}px` : undefined,
        overflowY: style?.overflowY,
      }),
      [style?.height, style?.maxHeight, style?.minHeight, style?.overflowY],
    );

    return <textarea ref={textareaRef} rows={1} defaultValue="" style={textareaStyle} />;
  }

  flushSync(() => {
    root.render(<Harness maxRows={initialMaxRows} minRows={initialMinRows} />);
  });

  const mounted: MountedHarness = {
    root,
    container,
    getApi: () => {
      if (!latestApi) throw new Error("Harness failed to initialize");
      return latestApi;
    },
    rerender: (nextMaxRows: number, nextMinRows = initialMinRows) => {
      flushSync(() => {
        root.render(<Harness maxRows={nextMaxRows} minRows={nextMinRows} />);
      });
    },
  };
  mountedHarnesses.push(mounted);
  return mounted;
}

afterEach(() => {
  for (const mounted of mountedHarnesses.splice(0)) {
    flushSync(() => mounted.root.unmount());
    mounted.container.remove();
  }
});

describe("useComposerHeight (web)", () => {
  it("starts at a single row and caps desktop growth at 5 rows before scrolling", () => {
    const mounted = mountHeightHarness(5);
    const textarea = mounted.getApi().getTextarea();

    expect(textarea.getBoundingClientRect().height).toBe(LINE_HEIGHT);
    expect(mounted.getApi().getScrollEnabled()).toBe(false);
    expect(getComputedStyle(textarea).overflowY).toBe("hidden");

    flushSync(() => mounted.getApi().setText("1\n2\n3\n4\n5"));
    expect(textarea.getBoundingClientRect().height).toBe(LINE_HEIGHT * 5);
    expect(mounted.getApi().getScrollEnabled()).toBe(false);
    expect(getComputedStyle(textarea).overflowY).toBe("hidden");

    flushSync(() => mounted.getApi().setText("1\n2\n3\n4\n5\n6\n7\n8"));
    expect(textarea.getBoundingClientRect().height).toBe(LINE_HEIGHT * 5);
    expect(mounted.getApi().getScrollEnabled()).toBe(true);
    expect(getComputedStyle(textarea).overflowY).toBe("auto");
    expect(textarea.scrollHeight).toBeGreaterThan(textarea.clientHeight);

    textarea.scrollTop = LINE_HEIGHT * 2;
    expect(textarea.scrollTop).toBeGreaterThan(0);

    flushSync(() => mounted.getApi().reset());
    expect(textarea.getBoundingClientRect().height).toBe(LINE_HEIGHT);
    expect(mounted.getApi().getScrollEnabled()).toBe(false);
    expect(getComputedStyle(textarea).overflowY).toBe("hidden");
  });

  it("caps mobile growth at 3 rows before scrolling and re-clamps when switching from desktop", () => {
    const mounted = mountHeightHarness(3);
    const textarea = mounted.getApi().getTextarea();

    expect(textarea.getBoundingClientRect().height).toBe(LINE_HEIGHT);

    flushSync(() => mounted.getApi().setText("1\n2\n3"));
    expect(textarea.getBoundingClientRect().height).toBe(LINE_HEIGHT * 3);
    expect(mounted.getApi().getScrollEnabled()).toBe(false);

    flushSync(() => mounted.getApi().setText("1\n2\n3\n4\n5"));
    expect(textarea.getBoundingClientRect().height).toBe(LINE_HEIGHT * 3);
    expect(mounted.getApi().getScrollEnabled()).toBe(true);
    expect(getComputedStyle(textarea).overflowY).toBe("auto");
    expect(textarea.scrollHeight).toBeGreaterThan(textarea.clientHeight);

    textarea.scrollTop = LINE_HEIGHT;
    expect(textarea.scrollTop).toBeGreaterThan(0);

    mounted.rerender(5);
    expect(textarea.getBoundingClientRect().height).toBe(LINE_HEIGHT * 5);
    expect(mounted.getApi().getScrollEnabled()).toBe(false);

    mounted.rerender(3);
    expect(textarea.getBoundingClientRect().height).toBe(LINE_HEIGHT * 3);
    expect(mounted.getApi().getScrollEnabled()).toBe(true);
  });

  it("supports a 2-row initial height while keeping the row cap and scroll behavior", () => {
    const mounted = mountHeightHarness(5, 2);
    const textarea = mounted.getApi().getTextarea();

    expect(textarea.getBoundingClientRect().height).toBe(LINE_HEIGHT * 2);
    expect(mounted.getApi().getScrollEnabled()).toBe(false);
    expect(getComputedStyle(textarea).overflowY).toBe("hidden");

    flushSync(() => mounted.getApi().setText("single line"));
    expect(textarea.getBoundingClientRect().height).toBe(LINE_HEIGHT * 2);

    flushSync(() => mounted.getApi().setText("1\n2\n3\n4\n5\n6"));
    expect(textarea.getBoundingClientRect().height).toBe(LINE_HEIGHT * 5);
    expect(mounted.getApi().getScrollEnabled()).toBe(true);
    expect(getComputedStyle(textarea).overflowY).toBe("auto");

    flushSync(() => mounted.getApi().reset());
    expect(textarea.getBoundingClientRect().height).toBe(LINE_HEIGHT * 2);
    expect(mounted.getApi().getScrollEnabled()).toBe(false);
  });
});
