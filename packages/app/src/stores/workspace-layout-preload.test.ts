import { describe, expect, it } from "vitest";
import { extractFocusedAgentIdFromPersistedLayout } from "./workspace-layout-preload";

describe("extractFocusedAgentIdFromPersistedLayout", () => {
  it("returns the focused agent tab id from the focused pane", () => {
    const raw = JSON.stringify({
      state: {
        layoutByWorkspace: {
          "srv-1:wks-1": {
            focusedPaneId: "pane-2",
            root: {
              kind: "group",
              group: {
                children: [
                  {
                    kind: "pane",
                    pane: {
                      id: "pane-1",
                      focusedTabId: "tab-a",
                      tabs: [{ tabId: "tab-a", target: { kind: "agent", agentId: "agent-a" } }],
                    },
                  },
                  {
                    kind: "pane",
                    pane: {
                      id: "pane-2",
                      focusedTabId: "tab-b",
                      tabs: [{ tabId: "tab-b", target: { kind: "agent", agentId: "agent-b" } }],
                    },
                  },
                ],
              },
            },
          },
        },
      },
    });

    expect(extractFocusedAgentIdFromPersistedLayout(raw, "srv-1", "wks-1")).toBe("agent-b");
  });

  it("falls back to the first agent tab when the focused tab is not an agent", () => {
    const raw = JSON.stringify({
      state: {
        layoutByWorkspace: {
          "srv-1:wks-1": {
            focusedPaneId: "pane-1",
            root: {
              kind: "pane",
              pane: {
                id: "pane-1",
                focusedTabId: "tab-term",
                tabs: [
                  { tabId: "tab-term", target: { kind: "terminal", terminalId: "t1" } },
                  { tabId: "tab-agent", target: { kind: "agent", agentId: "agent-fallback" } },
                ],
              },
            },
          },
        },
      },
    });

    expect(extractFocusedAgentIdFromPersistedLayout(raw, "srv-1", "wks-1")).toBe("agent-fallback");
  });

  it("returns null for malformed JSON or missing workspace entries", () => {
    expect(extractFocusedAgentIdFromPersistedLayout(null, "srv-1", "wks-1")).toBeNull();
    expect(extractFocusedAgentIdFromPersistedLayout("{invalid", "srv-1", "wks-1")).toBeNull();
    expect(
      extractFocusedAgentIdFromPersistedLayout(
        JSON.stringify({ state: { layoutByWorkspace: {} } }),
        "srv-1",
        "wks-1",
      ),
    ).toBeNull();
  });
});
