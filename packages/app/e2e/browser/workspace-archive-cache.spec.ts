import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { waitForWorkspaceInReplicaCache } from "../support/helpers/replica-cache-storage";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import {
  expectWorkspaceAbsentFromSidebar,
  selectWorkspaceInSidebar,
} from "../support/helpers/sidebar";
import { getServerId } from "../support/helpers/server-id";
import { waitForSidebarHydration } from "../support/helpers/workspace-ui";

async function archiveWorkspaceOutsideTheApp(workspace: SeededWorkspace): Promise<void> {
  const result = await workspace.client.archiveWorkspace(workspace.workspaceId);
  expect(result.error).toBeNull();
}

function readLastWorkspaceSelection(page: Page): Promise<string | null> {
  return page.evaluate(() => localStorage.getItem("paseo:last-workspace-route-selection"));
}

test.describe("Workspace archive cache coherence", () => {
  test("an archived selected workspace shows its archived thread with Unarchive and stays under Archived in the sidebar", async ({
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

      await archiveWorkspaceOutsideTheApp(workspace);

      await expectWorkspaceAbsentFromSidebar(page, workspace.workspaceId);
      await expect(page.getByTestId("archived-workspace-agent-view")).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByTestId("workspace-recovery-action")).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByText("Workspace unavailable", { exact: true })).toHaveCount(0);
      const collapsedRow = page
        .getByTestId("sidebar-archived-collapsed-row")
        .getByTestId(`sidebar-archived-row-${getServerId()}:${workspace.workspaceId}`);
      await expect(collapsedRow).toBeVisible({ timeout: 30_000 });
      await expect(collapsedRow).toHaveAttribute("aria-selected", "true");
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
