/**
 * @vitest-environment jsdom
 */
import React, { Profiler, useSyncExternalStore } from "react";
import { act } from "@testing-library/react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RetainedPanel, useRetainedPanelActive } from "./retained-panel";

function createStore() {
  let value = 0;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    bump: () => {
      value += 1;
      for (const listener of listeners) listener();
    },
  };
}

type Store = ReturnType<typeof createStore>;

const profile = { commits: 0 };
function countCommit() {
  profile.commits += 1;
}

function Chat({ id, store }: { id: string; store: Store }) {
  const value = useSyncExternalStore(store.subscribe, store.get);
  const active = useRetainedPanelActive();
  return <span data-testid={id}>{`${value}:${active ? "active" : "hidden"}`}</span>;
}

describe("RetainedPanel", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  // Hidden chats used to be suspended with react-freeze. In React 19.1 every update to a
  // suspended subtree schedules a prerender retry that suspends again, so a few hidden chats
  // receiving stream commits kept the renderer committing thousands of times a second.
  it("keeps hidden content mounted and commits once per update", () => {
    const chats = ["chat-0", "chat-1", "chat-2"].map((id) => ({ id, store: createStore() }));
    const render = (activeId: string) =>
      root.render(
        <Profiler id="panels" onRender={countCommit}>
          {chats.map((chat) => (
            <RetainedPanel key={chat.id} active={chat.id === activeId}>
              <Chat id={chat.id} store={chat.store} />
            </RetainedPanel>
          ))}
        </Profiler>,
      );

    act(() => render("chat-0"));
    profile.commits = 0;
    for (let round = 0; round < 5; round += 1) {
      act(() => {
        for (const chat of chats) chat.store.bump();
      });
    }

    expect(profile.commits).toBe(5);
    expect(container.querySelector('[data-testid="chat-2"]')?.textContent).toBe("5:hidden");

    act(() => render("chat-2"));
    expect(container.querySelector('[data-testid="chat-2"]')?.textContent).toBe("5:active");
  });
});
