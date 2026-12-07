import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import React, { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/contexts/toast-context";
import { useSessionStore, type Agent } from "@/stores/session-store";
import { ReplySuggestionsTrack } from "./reply-suggestions-track";

const SERVER_ID = "reply-suggestions-track-test";
const AGENT_ID = "agent-1";

interface Mounted {
  root: Root;
  container: HTMLDivElement;
}

const mounted: Mounted[] = [];

function mount(node: ReactNode): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<ToastProvider>{node}</ToastProvider>));
  mounted.push({ root, container });
  return container;
}

function seedAgent(client: DaemonClient): void {
  const store = useSessionStore.getState();
  store.initializeSession(SERVER_ID, client);
  store.updateSessionServerInfo(SERVER_ID, {
    serverId: SERVER_ID,
    hostname: "test-host",
    version: "0.18.2",
    capabilities: {},
    features: { agentReplySuggestions: true },
  });
  const agent = {
    id: AGENT_ID,
    serverId: SERVER_ID,
    provider: "claude",
    status: "idle",
    cwd: "/repo",
    replySuggestions: {
      turnId: "turn-1",
      suggestions: ["Use in-memory LRU cache", "Use Redis"],
      generatedAt: "2026-12-07T00:00:00.000Z",
    },
  } as unknown as Agent;
  store.setAgentDetails(SERVER_ID, () => new Map([[AGENT_ID, agent]]));
}

beforeEach(() => {
  vi.stubGlobal("React", React);
});

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.container.remove();
  }
  useSessionStore.getState().clearSession(SERVER_ID);
});

describe("ReplySuggestionsTrack", () => {
  it("shows a tooltip explaining the dismiss button on hover", async () => {
    const client = {
      recordReplySuggestionAction: vi.fn().mockResolvedValue(undefined),
    } as unknown as DaemonClient;
    seedAgent(client);

    mount(<ReplySuggestionsTrack serverId={SERVER_ID} agentId={AGENT_ID} />);

    const dismissButton = document.querySelector('[data-testid="reply-suggestions-dismiss"]');
    expect(dismissButton).toBeInstanceOf(HTMLElement);
    expect(document.body.textContent).not.toContain("Dismiss reply suggestions");

    await act(async () => {
      dismissButton?.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
      dismissButton?.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(document.body.textContent).toContain("Dismiss reply suggestions");
  });

  it("records the selected action before invoking onSelectSuggestion and prevents double-submit", async () => {
    const order: string[] = [];
    let resolveSubmit!: () => void;
    const pendingSubmit = new Promise<void>((resolve) => {
      resolveSubmit = resolve;
    });

    const recordReplySuggestionAction = vi.fn().mockImplementation(async () => {
      order.push("recordAction");
    });
    const onSelectSuggestion = vi.fn().mockImplementation(async (text: string) => {
      order.push(`submit:${text}`);
      await pendingSubmit;
    });

    const client = {
      recordReplySuggestionAction,
    } as unknown as DaemonClient;
    seedAgent(client);

    mount(
      <ReplySuggestionsTrack
        serverId={SERVER_ID}
        agentId={AGENT_ID}
        onSelectSuggestion={onSelectSuggestion}
      />,
    );

    const pill0 = document.querySelector('[data-testid="reply-suggestion-pill-0"]') as HTMLElement;
    expect(pill0).toBeInstanceOf(HTMLElement);

    await act(async () => {
      pill0.click();
      pill0.click();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(recordReplySuggestionAction).toHaveBeenCalledTimes(1);
    expect(recordReplySuggestionAction).toHaveBeenCalledWith({
      agentId: AGENT_ID,
      turnId: "turn-1",
      action: "selected",
      suggestionIndex: 0,
      suggestionText: "Use in-memory LRU cache",
    });
    expect(onSelectSuggestion).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["recordAction", "submit:Use in-memory LRU cache"]);

    await act(async () => {
      resolveSubmit();
      await pendingSubmit;
    });
  });
});
