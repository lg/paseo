export const WORKSPACE_LAYOUT_STORAGE_KEY = "workspace-layout-state";

interface PersistedTabLike {
  tabId?: unknown;
  target?: {
    kind?: unknown;
    agentId?: unknown;
  };
}

interface PersistedSplitNodeLike {
  kind?: unknown;
  pane?: {
    id?: unknown;
    focusedTabId?: unknown;
    hidden?: unknown;
    tabs?: unknown;
  };
  group?: {
    children?: unknown;
  };
}

function findPersistedPane(
  node: unknown,
  paneId: string | null,
): PersistedSplitNodeLike["pane"] | null {
  if (!node || typeof node !== "object") return null;
  const candidate = node as PersistedSplitNodeLike;
  if (candidate.kind === "pane" && candidate.pane && typeof candidate.pane === "object") {
    if (paneId === null) {
      return candidate.pane.hidden === true ? null : candidate.pane;
    }
    return candidate.pane.id === paneId ? candidate.pane : null;
  }
  if (candidate.kind === "group" && Array.isArray(candidate.group?.children)) {
    for (const child of candidate.group.children) {
      const found = findPersistedPane(child, paneId);
      if (found) return found;
    }
  }
  return null;
}

function collectPersistedTabs(node: unknown, out: PersistedTabLike[]): void {
  if (!node || typeof node !== "object") return;
  const candidate = node as PersistedSplitNodeLike;
  if (candidate.kind === "pane" && Array.isArray(candidate.pane?.tabs)) {
    for (const tab of candidate.pane.tabs) {
      if (tab && typeof tab === "object") out.push(tab as PersistedTabLike);
    }
    return;
  }
  if (candidate.kind === "group" && Array.isArray(candidate.group?.children)) {
    for (const child of candidate.group.children) {
      collectPersistedTabs(child, out);
    }
  }
}

function getAgentIdFromTab(tab: PersistedTabLike | undefined): string | null {
  if (tab?.target?.kind !== "agent") return null;
  const { agentId } = tab.target;
  return typeof agentId === "string" && agentId.length > 0 ? agentId : null;
}

function parseWorkspaceLayoutEntry(
  raw: string | null,
  serverId: string,
  workspaceId: string,
): { root?: unknown; focusedPaneId?: unknown } | null {
  if (!raw || !serverId || !workspaceId) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const state = (parsed as { state?: unknown }).state;
  if (!state || typeof state !== "object") return null;
  const layoutByWorkspace = (state as { layoutByWorkspace?: unknown }).layoutByWorkspace;
  if (!layoutByWorkspace || typeof layoutByWorkspace !== "object") return null;
  const layout = (layoutByWorkspace as Record<string, unknown>)[`${serverId}:${workspaceId}`];
  return layout && typeof layout === "object"
    ? (layout as { root?: unknown; focusedPaneId?: unknown })
    : null;
}

/**
 * Extracts the focused (or first) agent tab id for a workspace directly from the raw persisted
 * Zustand blob without running full Zod validation, so startup can preload that agent's cached
 * timeline before React mounts the workspace route.
 */
export function extractFocusedAgentIdFromPersistedLayout(
  raw: string | null,
  serverId: string,
  workspaceId: string,
): string | null {
  const layout = parseWorkspaceLayoutEntry(raw, serverId, workspaceId);
  if (!layout) return null;

  const { root, focusedPaneId } = layout;
  const tabs: PersistedTabLike[] = [];
  collectPersistedTabs(root, tabs);
  if (tabs.length === 0) return null;

  const pane =
    (typeof focusedPaneId === "string" ? findPersistedPane(root, focusedPaneId) : null) ??
    findPersistedPane(root, null);
  if (typeof pane?.focusedTabId === "string") {
    const focusedId = getAgentIdFromTab(tabs.find((tab) => tab.tabId === pane.focusedTabId));
    if (focusedId) return focusedId;
  }

  for (const tab of tabs) {
    const agentId = getAgentIdFromTab(tab);
    if (agentId) return agentId;
  }
  return null;
}
