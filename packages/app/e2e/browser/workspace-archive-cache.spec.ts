import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { getE2EDaemonPort } from "../support/helpers/daemon-port";
import { waitForWorkspaceInReplicaCache } from "../support/helpers/replica-cache-storage";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import {
  expectWorkspaceAbsentFromSidebar,
  selectWorkspaceInSidebar,
} from "../support/helpers/sidebar";
import { getServerId } from "../support/helpers/server-id";
import { expandArchivedGroup } from "../support/helpers/workspace-recovery";
import { waitForSidebarHydration } from "../support/helpers/workspace-ui";

test.use({ e2eInjectPaseoTools: true });

async function archiveWorkspaceOutsideTheApp(workspace: SeededWorkspace): Promise<void> {
  const result = await workspace.client.archiveWorkspace(workspace.workspaceId);
  expect(result.error).toBeNull();
}

function readLastWorkspaceSelection(page: Page): Promise<string | null> {
  return page.evaluate(() => localStorage.getItem("paseo:last-workspace-route-selection"));
}

interface ArchiveTransitionSample {
  sentinelVisible: boolean;
  sentinelSameNode: boolean;
  hasLoadingWorkspace: boolean;
  hasAgentLoading: boolean;
  hasWorkspaceArchivedText: boolean;
  hasArchivedAgentCallout: boolean;
  hasArchivedWorkspaceView: boolean;
  recoveryLabel: string | null;
  hasComposer: boolean;
}

async function startArchiveTransitionObserver(page: Page, sentinelText: string): Promise<void> {
  await page.evaluate((text) => {
    const samples: ArchiveTransitionSample[] = [];
    let lastSignature = "";

    const findSentinelElement = (): HTMLElement | null => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node: Node | null;
      while ((node = walker.nextNode())) {
        if (node.textContent?.trim() === text) {
          return node.parentElement;
        }
      }
      return null;
    };

    const initialSentinel = findSentinelElement();
    if (!initialSentinel) {
      throw new Error(`Expected sentinel text in DOM before transition: ${text}`);
    }
    initialSentinel.dataset.paseoArchiveSentinel = "1";

    const record = () => {
      const sentinel = findSentinelElement();
      const bodyText = document.body.innerText;
      const sample: ArchiveTransitionSample = {
        sentinelVisible: Boolean(sentinel),
        sentinelSameNode: Boolean(sentinel && sentinel.dataset.paseoArchiveSentinel === "1"),
        hasLoadingWorkspace: bodyText.includes("Loading workspace"),
        hasAgentLoading: Boolean(document.querySelector('[data-testid="agent-loading"]')),
        hasWorkspaceArchivedText: bodyText.includes("Workspace archived"),
        hasArchivedAgentCallout: Boolean(
          document.querySelector('[data-testid="agent-archived-callout"]'),
        ),
        hasArchivedWorkspaceView: Boolean(
          document.querySelector('[data-testid="archived-workspace-agent-view"]'),
        ),
        recoveryLabel:
          document
            .querySelector('[data-testid="workspace-recovery-action"]')
            ?.textContent?.trim() ?? null,
        hasComposer: Boolean(
          document.querySelector(
            'textarea, [contenteditable="true"], [data-testid="message-input"]',
          ),
        ),
      };
      const signature = JSON.stringify(sample);
      if (signature !== lastSignature) {
        lastSignature = signature;
        samples.push(sample);
      }
    };

    record();
    const observer = new MutationObserver(record);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    let active = true;
    const tick = () => {
      if (!active) return;
      record();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    (
      window as unknown as {
        __stopPaseoArchiveTransitionObserver?: () => ArchiveTransitionSample[];
      }
    ).__stopPaseoArchiveTransitionObserver = () => {
      active = false;
      observer.disconnect();
      return samples;
    };
  }, sentinelText);
}

function stopArchiveTransitionObserver(page: Page): Promise<ArchiveTransitionSample[]> {
  return page.evaluate(() => {
    const stop = (
      window as unknown as {
        __stopPaseoArchiveTransitionObserver?: () => ArchiveTransitionSample[];
      }
    ).__stopPaseoArchiveTransitionObserver;
    return stop ? stop() : [];
  });
}

test.describe("Workspace archive cache coherence", () => {
  test("an archived selected workspace swaps smoothly in place to Unarchive without flashing and stays under Archived in the sidebar", async ({
    page,
  }) => {
    const workspace = await seedWorkspace({ repoPrefix: "archive-cache-" });

    try {
      const agent = await workspace.client.createAgent({
        provider: "mock",
        model: "e2e-resumable-stream",
        modeId: "load-test",
        cwd: workspace.workspaceDirectory,
        workspaceId: workspace.workspaceId,
        title: "Archived while open",
        initialPrompt: "Emit synthetic reply ARCHIVED_WHILE_OPEN_SENTINEL",
      });
      expect((await workspace.client.waitForFinish(agent.id, 30_000)).status).toBe("idle");

      await gotoAppShell(page);
      await waitForSidebarHydration(page);
      await selectWorkspaceInSidebar(page, workspace.workspaceId);
      await waitForWorkspaceInReplicaCache(page, workspace.workspaceId);
      await expect(
        page.getByTestId("assistant-message").getByText("ARCHIVED_WHILE_OPEN_SENTINEL"),
      ).toBeVisible({ timeout: 30_000 });

      await startArchiveTransitionObserver(page, "ARCHIVED_WHILE_OPEN_SENTINEL");
      await archiveWorkspaceOutsideTheApp(workspace);

      await expectWorkspaceAbsentFromSidebar(page, workspace.workspaceId);
      await expect(page.getByTestId("archived-workspace-agent-view")).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByTestId("workspace-recovery-action")).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByTestId("composer-archive-transition")).toHaveAttribute(
        "data-phase",
        "idle",
        { timeout: 10_000 },
      );
      const archiveSamples = await stopArchiveTransitionObserver(page);
      expect(archiveSamples.length).toBeGreaterThanOrEqual(2);
      for (const sample of archiveSamples) {
        expect(sample.sentinelVisible).toBe(true);
        expect(sample.sentinelSameNode).toBe(true);
        expect(sample.hasLoadingWorkspace).toBe(false);
        expect(sample.hasAgentLoading).toBe(false);
        expect(sample.hasWorkspaceArchivedText).toBe(false);
        expect(sample.hasArchivedAgentCallout).toBe(false);
      }
      expect(archiveSamples.at(-1)).toMatchObject({
        hasArchivedWorkspaceView: true,
        recoveryLabel: "Unarchive",
        hasComposer: false,
      });

      await expect(page.getByText("Workspace unavailable", { exact: true })).toHaveCount(0);
      const collapsedRow = page
        .getByTestId("sidebar-archived-collapsed-row")
        .getByTestId(`sidebar-archived-row-${getServerId()}:${workspace.workspaceId}`);
      await expect(collapsedRow).toBeVisible({ timeout: 30_000 });
      await expect(collapsedRow).toHaveAttribute("aria-selected", "true");

      // Restoring from the in-place archived view keeps the same mounted transcript too.
      await startArchiveTransitionObserver(page, "ARCHIVED_WHILE_OPEN_SENTINEL");
      await page.getByTestId("workspace-recovery-action").click();
      await expect(page.getByTestId("workspace-recovery-action")).toHaveCount(0, {
        timeout: 30_000,
      });
      await expect(page.getByTestId("composer-archive-transition")).toHaveAttribute(
        "data-phase",
        "idle",
        { timeout: 10_000 },
      );
      const restoreSamples = await stopArchiveTransitionObserver(page);
      for (const sample of restoreSamples) {
        expect(sample.sentinelVisible).toBe(true);
        expect(sample.sentinelSameNode).toBe(true);
        expect(sample.hasLoadingWorkspace).toBe(false);
        expect(sample.hasAgentLoading).toBe(false);
        expect(sample.hasWorkspaceArchivedText).toBe(false);
        expect(sample.hasArchivedAgentCallout).toBe(false);
      }
      expect(restoreSamples.at(-1)).toMatchObject({
        hasArchivedWorkspaceView: false,
        recoveryLabel: null,
        hasComposer: true,
      });
    } finally {
      await workspace.cleanup();
    }
  });

  test("cold launch redirects home when the cached last workspace was archived while closed", async ({
    page,
  }) => {
    const workspace = await seedWorkspace({ repoPrefix: "archive-launch-" });

    try {
      await gotoAppShell(page);
      await waitForSidebarHydration(page);
      await selectWorkspaceInSidebar(page, workspace.workspaceId);
      await waitForWorkspaceInReplicaCache(page, workspace.workspaceId);
      await expect.poll(() => readLastWorkspaceSelection(page)).toContain(workspace.workspaceId);

      // Leave the app before archiving so the durable cache keeps the stale workspace row.
      await page.goto("about:blank");
      await archiveWorkspaceOutsideTheApp(workspace);

      await gotoAppShell(page);

      await expect(page).toHaveURL(/\/open-project$/, { timeout: 30_000 });
      await expect(page.getByTestId("open-project-home")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText("Workspace unavailable", { exact: true })).toHaveCount(0);
      await expect.poll(() => readLastWorkspaceSelection(page)).toBeNull();
    } finally {
      await workspace.cleanup();
    }
  });
});

test.describe("Deferred self-archive sidebar transition", () => {
  test("moves directly from Working to Archived without jumping to Ready to review or Done", async ({
    page,
  }) => {
    const base = await seedWorkspace({ repoPrefix: "deferred-archive-sidebar-" });
    const mcp = new Client({ name: "deferred-archive-sidebar-test", version: "1.0.0" });

    try {
      const targetWt = await base.client.createWorkspace({
        source: {
          kind: "worktree",
          cwd: base.repoPath,
          action: "branch-off",
          baseBranch: "main",
          worktreeSlug: "self-archive-direct",
        },
        title: "Self archive direct",
      });
      expect(targetWt.error).toBeNull();
      const targetWsId = targetWt.workspace!.id;
      const targetDir = targetWt.workspace!.workspaceDirectory;

      const agent = await base.client.createAgent({
        provider: "mock",
        model: "e2e-fast-stream",
        modeId: "load-test",
        cwd: targetDir,
        workspaceId: targetWsId,
        title: "Self archive direct",
      });

      await gotoAppShell(page);
      await waitForSidebarHydration(page);
      await selectWorkspaceInSidebar(page, targetWsId);

      await mcp.connect(
        new StreamableHTTPClientTransport(
          new URL(
            `http://127.0.0.1:${getE2EDaemonPort()}/mcp/agents?callerAgentId=${encodeURIComponent(agent.id)}`,
          ),
        ),
      );

      // Start a 2s streaming turn so the workspace enters Working.
      await base.client.sendAgentMessage(agent.id, "Finish and archive this workspace");
      const workingGroup = page.getByTestId("sidebar-status-group-running").first();
      await expect(workingGroup).toBeVisible({ timeout: 15_000 });

      // Watch every DOM mutation and frame to record any bucket the target workspace enters.
      const serverId = getServerId();
      const targetRowTestId = `sidebar-workspace-row-${serverId}:${targetWsId}`;
      const targetArchivedTestId = `sidebar-archived-row-${serverId}:${targetWsId}`;
      await page.evaluate(
        ({ activeTestId, archivedTestId }) => {
          const observedBuckets: string[] = [];
          const record = () => {
            const activeRow = document.querySelector<HTMLElement>(
              `[data-testid="${activeTestId}"]`,
            );
            if (activeRow) {
              const group = activeRow.closest<HTMLElement>(
                '[data-testid^="sidebar-status-group-"]',
              );
              const bucket = group?.dataset.testid ?? "active-unknown";
              if (observedBuckets.at(-1) !== bucket) {
                observedBuckets.push(bucket);
              }
              return;
            }
            if (document.querySelector(`[data-testid="${archivedTestId}"]`)) {
              if (observedBuckets.at(-1) !== "archived") {
                observedBuckets.push("archived");
              }
            }
          };
          record();
          const observer = new MutationObserver(record);
          observer.observe(document.body, { childList: true, subtree: true, attributes: true });
          let active = true;
          const tick = () => {
            if (!active) return;
            record();
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
          (
            window as unknown as { __stopDeferredArchiveBucketObserver?: () => string[] }
          ).__stopDeferredArchiveBucketObserver = () => {
            active = false;
            observer.disconnect();
            return observedBuckets;
          };
        },
        { activeTestId: targetRowTestId, archivedTestId: targetArchivedTestId },
      );

      const archiveRes = await mcp.callTool({
        name: "archive_workspace",
        arguments: { workspaceId: targetWsId },
      });
      expect(archiveRes.isError).not.toBe(true);
      expect(archiveRes.structuredContent).toMatchObject({
        workspaceId: targetWsId,
        deferred: true,
      });

      await expectWorkspaceAbsentFromSidebar(page, targetWsId);
      await expandArchivedGroup(page);
      await expect(
        page.getByTestId(targetArchivedTestId).filter({ visible: true }).first(),
      ).toBeVisible({
        timeout: 30_000,
      });

      const observedBuckets = await page.evaluate(() => {
        const stop = (window as unknown as { __stopDeferredArchiveBucketObserver?: () => string[] })
          .__stopDeferredArchiveBucketObserver;
        return stop ? stop() : [];
      });
      expect(observedBuckets).not.toContain("sidebar-status-group-attention");
      expect(observedBuckets).not.toContain("sidebar-status-group-done");
    } finally {
      await mcp.close().catch(() => {});
      await base.cleanup();
    }
  });
});
