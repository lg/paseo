import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { within } from "@testing-library/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n as testI18n } from "@/i18n/i18next";
import {
  createStickyLastMessageStore,
  DEFAULT_STICKY_MOTION,
  type StickyLastMessageStore,
} from "./model";
import { StickyLastMessageBanner } from "./view";

void testI18n;
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

beforeEach(() => vi.stubGlobal("React", React));

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement("div");
  container.style.cssText = "position:relative;width:420px;height:400px";
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const view = () => within(container);

function renderBanner(store: StickyLastMessageStore, onJumpToMessage = vi.fn()) {
  act(() =>
    root.render(<StickyLastMessageBanner store={store} onJumpToMessage={onJumpToMessage} />),
  );
  return { store, onJumpToMessage };
}

describe("StickyLastMessageBanner", () => {
  it("renders nothing when empty, mounts seamlessly, and applies scroll motion directly to DOM nodes", () => {
    const store = createStickyLastMessageStore();
    renderBanner(store);

    expect(view().queryByTestId("sticky-last-message")).toBeNull();

    const longText = Array.from({ length: 6 }, (_, index) => `Line ${index + 1}`).join("\n");
    act(() =>
      store.setFrame({
        message: { id: "u1", messageId: "msg-1", text: longText },
        motion: DEFAULT_STICKY_MOTION,
      }),
    );

    expect(view().getByTestId("sticky-last-message")).toBeTruthy();
    const collapsedHeight = store.getHeight("u1");
    expect(collapsedHeight).toBeGreaterThan(0);

    // Motion updates mutate DOM transform, maxHeight, and opacities synchronously.
    store.setFrame({
      message: { id: "u1", messageId: "msg-1", text: longText },
      motion: {
        translateY: -24,
        extraHeight: 21,
        fadeOpacity: 0.4,
        shadowOpacity: 0,
        scrimOpacity: 0,
      },
    });
    expect(view().getByTestId("sticky-last-message-slot").style.transform).toBe(
      "translateY(-24px)",
    );
    expect(view().getByTestId("sticky-last-message-clip").style.maxHeight).toBe("63px");
    expect(view().getByTestId("sticky-last-message-fade").style.opacity).toBe("0.4");
    expect(view().getByTestId("sticky-last-message-shadow").style.opacity).toBe("0");
    expect(view().getByTestId("sticky-last-message-scrim").style.opacity).toBe("0");
    // Unfolding never alters the cached collapsed bubble height.
    expect(store.getHeight("u1")).toBe(collapsedHeight);
  });

  it("shows no fade for messages up to 2 lines", () => {
    const store = createStickyLastMessageStore();
    store.setFrame({
      message: { id: "u1", messageId: "msg-1", text: "Line 1\nLine 2" },
      motion: DEFAULT_STICKY_MOTION,
    });
    renderBanner(store);

    expect(view().queryByTestId("sticky-last-message-fade")).toBeNull();
  });

  it("caps long messages at 2 lines and paints the bottom fade on the first frame", () => {
    const store = createStickyLastMessageStore();
    const longText = Array.from({ length: 10 }, (_, index) => `Line ${index + 1}`).join("\n");
    store.setFrame({
      message: { id: "u1", messageId: "msg-1", text: longText },
      motion: DEFAULT_STICKY_MOTION,
    });
    renderBanner(store);

    const button = view().getByTestId("sticky-last-message");
    expect(view().getByTestId("sticky-last-message-fade")).toBeTruthy();
    // 2 lines at 15px * 1.4 = 42px + vertical padding (32px) = 74px.
    expect(button.getBoundingClientRect().height).toBeLessThanOrEqual(80);
  });

  it("jumps to the currently floating prompt when clicked", () => {
    const store = createStickyLastMessageStore();
    store.setFrame({
      message: { id: "u2", messageId: "msg-42", text: "Jump back to me" },
      motion: DEFAULT_STICKY_MOTION,
    });
    const onJumpToMessage = vi.fn();
    renderBanner(store, onJumpToMessage);

    act(() => {
      view().getByTestId("sticky-last-message").click();
    });

    expect(onJumpToMessage).toHaveBeenCalledWith("msg-42");
  });
});
