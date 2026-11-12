import { expect, type Page } from "@playwright/test";
import { submitMessage } from "./composer";
import { seedWorkspace, type SeedDaemonClient } from "./seed-client";
import { getServerId } from "./server-id";
import { buildHostAgentDetailRoute } from "../../../src/utils/host-routes";

export interface MockAgentWorkspace {
  agentId: string;
  workspaceId: string;
  cwd: string;
  client: SeedDaemonClient;
  cleanup(): Promise<void>;
}

export interface MockAgentOptions {
  repoPrefix: string;
  title: string;
  repo?: Parameters<typeof seedWorkspace>[0]["repo"];
  port?: number;
  initialPrompt?: string;
  model?: string;
  thinkingOptionId?: string;
  modeId?: string;
  featureValues?: Record<string, unknown>;
}

/**
 * Seeds a temp git repo, opens it as a project, and creates a ready mock-provider
 * agent in it via the daemon. Returns the agent id plus a cleanup that closes the
 * client and removes the repo. Pair with {@link openAgentRoute} to drive the UI.
 */
export async function seedMockAgentWorkspace(
  options: MockAgentOptions,
): Promise<MockAgentWorkspace> {
  const workspace = await seedWorkspace({
    repoPrefix: options.repoPrefix,
    repo: options.repo,
    port: options.port,
  });
  try {
    const agent = await workspace.client.createAgent({
      provider: "mock",
      cwd: workspace.repoPath,
      workspaceId: workspace.workspaceId,
      title: options.title,
      modeId: options.modeId ?? "load-test",
      model: options.model ?? "e2e-fast-stream",
      thinkingOptionId: options.thinkingOptionId,
      initialPrompt: options.initialPrompt,
      featureValues: options.featureValues,
    });
    return {
      agentId: agent.id,
      workspaceId: workspace.workspaceId,
      cwd: workspace.repoPath,
      client: workspace.client,
      cleanup: workspace.cleanup,
    };
  } catch (error) {
    await workspace.cleanup();
    throw error;
  }
}

export async function seedRunningMockAgentWorkspace(
  options: MockAgentOptions,
): Promise<MockAgentWorkspace> {
  const agent = await seedMockAgentWorkspace(options);
  try {
    await agent.client.waitForAgentUpsert(
      agent.agentId,
      (snapshot) => snapshot.status === "running",
      15_000,
    );
    return agent;
  } catch (error) {
    await agent.cleanup();
    throw error;
  }
}

export function buildAgentRoute(
  workspaceId: string,
  agentId: string,
  serverId = getServerId(),
): string {
  return buildHostAgentDetailRoute(serverId, agentId, workspaceId);
}

/** Boots the app directly at the agent's workspace route and waits for the open intent to settle. */
export async function openAgentRoute(
  page: Page,
  input: { workspaceId: string; agentId: string },
): Promise<void> {
  await page.goto(buildAgentRoute(input.workspaceId, input.agentId), { waitUntil: "commit" });
  await page.waitForURL(
    (url) => url.pathname.includes("/workspace/") && !url.searchParams.has("open"),
    { timeout: 60_000, waitUntil: "commit" },
  );
}

/** Sends a prompt through the composer and waits for the mock agent to finish the turn. */
export async function completeMockTurn(
  page: Page,
  agent: Pick<MockAgentWorkspace, "agentId" | "client">,
  prompt: string,
): Promise<void> {
  await submitMessage(page, prompt);
  await expect(page.getByTestId("user-message").filter({ hasText: prompt })).toBeVisible();
  const finish = await agent.client.waitForFinish(agent.agentId, 30_000);
  expect(finish.status).toBe("idle");
}

/**
 * Reloads the page with the app's local agent cache emptied, so what the chat shows next
 * came from the daemon and not from IndexedDB.
 */
export async function reloadWithoutAgentCache(page: Page, url = page.url()): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  // Unmount first so an open connection cannot repopulate the cache while it is cleared.
  await page.goto("about:blank");
  await cdp.send("Storage.clearDataForOrigin", {
    origin: new URL(url).origin,
    storageTypes: "indexeddb,cache_storage",
  });
  await page.goto(url);
  await cdp.detach();
}

/** Archives the agent out of band, then opens it in a page that holds no cache of it. */
export async function archiveAgentAndOpenCold(
  page: Page,
  agent: Pick<MockAgentWorkspace, "agentId" | "client">,
): Promise<void> {
  await agent.client.archiveAgent(agent.agentId);
  await expect
    .poll(
      async () =>
        (await agent.client.fetchAgent({ agentId: agent.agentId }))?.agent.archivedAt ?? null,
      { timeout: 30_000 },
    )
    .not.toBeNull();
  await reloadWithoutAgentCache(
    page,
    new URL(buildHostAgentDetailRoute(getServerId(), agent.agentId), page.url()).toString(),
  );
  await expect(page.getByText("This agent is archived", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
}
