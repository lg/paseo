import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { within } from "@testing-library/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n as testI18n } from "@/i18n/i18next";
import { createStickyLastMessageVisibility, type StickyLastMessage } from "./model";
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

function renderBanner(
  message: StickyLastMessage | null,
  visibility = createStickyLastMessageVisibility(),
  onJumpToMessage = vi.fn(),
) {
  act(() =>
    root.render(
      <StickyLastMessageBanner
        message={message}
        visibility={visibility}
        onJumpToMessage={onJumpToMessage}
      />,
    ),
  );
  return { visibility, onJumpToMessage };
}

describe("StickyLastMessageBanner", () => {
  it("renders nothing while visibility is false and mounts when scrolled past top", () => {
    const visibility = createStickyLastMessageVisibility();
    renderBanner({ id: "u1", messageId: "msg-1", text: "Fix the sticky header" }, visibility);

    expect(view().queryByTestId("sticky-last-message")).toBeNull();

    act(() => visibility.set(true));

    expect(view().getByTestId("sticky-last-message")).toBeTruthy();
    expect(view().getByText("Fix the sticky header")).toBeTruthy();
  });

  it("shows no fade for messages up to 3 lines", () => {
    const visibility = createStickyLastMessageVisibility();
    visibility.set(true);
    renderBanner({ id: "u1", messageId: "msg-1", text: "Line 1\nLine 2\nLine 3" }, visibility);

    expect(view().queryByTestId("sticky-last-message-fade")).toBeNull();
  });

  it("caps long messages at 3 lines and paints the bottom fade on the first frame", () => {
    const visibility = createStickyLastMessageVisibility();
    visibility.set(true);
    const longText = Array.from({ length: 10 }, (_, index) => `Line ${index + 1}`).join("\n");
    renderBanner({ id: "u1", messageId: "msg-1", text: longText }, visibility);

    const button = view().getByTestId("sticky-last-message");
    expect(view().getByTestId("sticky-last-message-fade")).toBeTruthy();
    // 3 lines at 15px * 1.4 = 63px + vertical padding (16px) + border (2px) = 81px.
    expect(button.getBoundingClientRect().height).toBeLessThanOrEqual(90);
  });

  it("jumps to the last message when clicked", () => {
    const visibility = createStickyLastMessageVisibility();
    visibility.set(true);
    const onJumpToMessage = vi.fn();
    renderBanner(
      { id: "u1", messageId: "msg-42", text: "Jump back to me" },
      visibility,
      onJumpToMessage,
    );

    act(() => {
      view().getByTestId("sticky-last-message").click();
    });

    expect(onJumpToMessage).toHaveBeenCalledWith("msg-42");
  });
});
