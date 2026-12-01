import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { seedWorkspace } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";
import {
  closeWorkspaceContextMenu,
  expectWorkspaceContextMenuActions,
  expectWorkspaceContextMenuOwnsAttention,
  expectWorkspaceRowHoverCleared,
  openWorkspaceContextMenu,
  showWorkspaceHoverCard,
} from "../support/helpers/sidebar";

function readClipboardText(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

test.describe("Sidebar context menus", () => {
  test("right-clicking a workspace row opens its actions at the pointer", async ({ page }) => {
    const workspace = await seedWorkspace({ repoPrefix: "sidebar-context-menu-" });

    try {
      await gotoAppShell(page);

      await showWorkspaceHoverCard(page, workspace.workspaceId);
      await openWorkspaceContextMenu(page, workspace.workspaceId);
      await expectWorkspaceContextMenuActions(page, workspace.workspaceId);
      await expectWorkspaceContextMenuOwnsAttention(page);

      await closeWorkspaceContextMenu(page, workspace.workspaceId);
      await expectWorkspaceRowHoverCleared(page, workspace.workspaceId);
    } finally {
      await workspace.cleanup();
    }
  });

  test("copies workspace ID with host name and workspace name from the context menu", async ({
    context,
    page,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const workspace = await seedWorkspace({
      repoPrefix: "sidebar-copy-ws-",
      title: "Copyable Workspace Title",
    });

    try {
      await gotoAppShell(page);

      const serverId = getServerId();
      const workspaceKey = `${serverId}:${workspace.workspaceId}`;

      await openWorkspaceContextMenu(page, workspace.workspaceId);
      await page.getByTestId(`sidebar-workspace-menu-copy-workspace-id-${workspaceKey}`).click();
      await expect(page.getByText("Copied Workspace ID", { exact: true })).toBeVisible({
        timeout: 15_000,
      });
      await expect.poll(() => readClipboardText(page)).toBe(`localhost:${workspace.workspaceId}`);

      await openWorkspaceContextMenu(page, workspace.workspaceId);
      await page.getByTestId(`sidebar-workspace-menu-copy-workspace-name-${workspaceKey}`).click();
      await expect(page.getByText("Copied Workspace name", { exact: true })).toBeVisible({
        timeout: 15_000,
      });
      await expect.poll(() => readClipboardText(page)).toBe("Copyable Workspace Title");
    } finally {
      await workspace.cleanup();
    }
  });
});
