import type { Locator } from "@playwright/test";
import { test, expect, type Page } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { gotoWorkspace, clickNewTerminal } from "../support/helpers/launcher";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import { seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { getServerId } from "../support/helpers/server-id";
import { openNewWorkspaceMenu, waitForSidebarHydration } from "../support/helpers/workspace-ui";
import { expandArchivedGroup } from "../support/helpers/workspace-recovery";

// Model B sidebar shape: every project — git or non-git — gets a button in the
// `+` menu at the top of the sidebar, the deepest sidebar level is the workspace row, and
// tabs/agents/terminals NEVER appear in the sidebar. These specs prove all three
// invariants end to end.

function workspaceRow(page: Page, workspaceId: string) {
  return page.getByTestId(`sidebar-workspace-row-${getServerId()}:${workspaceId}`);
}

function projectLauncherButton(menu: Locator, project: SeededWorkspace) {
  return menu.getByTestId(`sidebar-project-launcher-${getServerId()}-${project.projectId}`);
}

async function seedSecondWorkspace(seeded: SeededWorkspace, title: string): Promise<string> {
  const created = await seeded.client.createWorkspace({
    source: { kind: "directory", path: seeded.repoPath, projectId: seeded.projectId },
    title,
  });
  if (!created.workspace) {
    throw new Error(created.error ?? `Failed to create second workspace for ${seeded.projectId}`);
  }
  return created.workspace.id;
}

test.describe("Model B sidebar shape", () => {
  test.describe.configure({ timeout: 180_000 });

  test("git and non-git projects both show every workspace row and a launcher button, and the global button covers both", async ({
    page,
  }) => {
    const gitProject = await seedWorkspace({ repoPrefix: "model-b-git-" });
    const nonGitProject = await seedWorkspace({ repoPrefix: "model-b-nongit-", git: false });

    try {
      const gitSecondId = await seedSecondWorkspace(gitProject, "Git second");
      const nonGitSecondId = await seedSecondWorkspace(nonGitProject, "Non-git second");

      await gotoAppShell(page);
      await waitForSidebarHydration(page);

      // Every workspace row of both projects shows.
      await expect(workspaceRow(page, gitProject.workspaceId)).toBeVisible({ timeout: 30_000 });
      await expect(workspaceRow(page, gitSecondId)).toBeVisible({ timeout: 30_000 });
      await expect(workspaceRow(page, nonGitProject.workspaceId)).toBeVisible({ timeout: 30_000 });
      await expect(workspaceRow(page, nonGitSecondId)).toBeVisible({ timeout: 30_000 });

      // Both projects get a launcher button: the git project can branch off a
      // worktree, and the non-git project can add another workspace because the
      // host supports workspaceMultiplicity.
      const menu = await openNewWorkspaceMenu(page);
      await expect(projectLauncherButton(menu, gitProject)).toBeVisible({ timeout: 30_000 });
      await expect(projectLauncherButton(menu, nonGitProject)).toBeVisible({ timeout: 30_000 });
      await page.keyboard.press("Escape");
    } finally {
      await gitProject.cleanup();
      await nonGitProject.cleanup();
    }
  });

  test("projects with only hidden background workspaces still appear in the + launcher", async ({
    page,
  }) => {
    const visibleProject = await seedWorkspace({ repoPrefix: "model-b-visible-" });
    const backgroundProject = await seedWorkspace({
      repoPrefix: "model-b-bg-",
      background: true,
    });

    try {
      await gotoAppShell(page);
      await waitForSidebarHydration(page);

      // Show background is off by default: the background workspace row stays hidden,
      // while its project still appears in the `+` launcher.
      await expect(workspaceRow(page, visibleProject.workspaceId)).toBeVisible({ timeout: 30_000 });
      await expect(workspaceRow(page, backgroundProject.workspaceId)).toHaveCount(0);

      const menu = await openNewWorkspaceMenu(page);
      await expect(projectLauncherButton(menu, visibleProject)).toBeVisible({ timeout: 15_000 });
      await expect(projectLauncherButton(menu, backgroundProject)).toBeVisible({ timeout: 15_000 });
      await page.keyboard.press("Escape");
    } finally {
      await visibleProject.cleanup();
      await backgroundProject.cleanup();
    }
  });

  test("no tab, agent, or terminal ever renders as a sidebar row", async ({ page }) => {
    const mock = await seedMockAgentWorkspace({
      repoPrefix: "model-b-leaf-",
      title: "Leaf workspace",
    });

    try {
      // Open the workspace and materialize both an agent tab and a terminal tab.
      await gotoWorkspace(page, mock.workspaceId);
      await expect(
        page.getByTestId(`workspace-tab-agent_${mock.agentId}`).filter({ visible: true }),
      ).toBeVisible();

      await clickNewTerminal(page);
      await expect(
        page.locator('[data-testid^="workspace-tab-terminal_"]').filter({ visible: true }).first(),
      ).toBeVisible({ timeout: 30_000 });

      // The deepest level inside the sidebar is the workspace row: no tab,
      // agent, or terminal element appears as a sidebar descendant.
      const sidebar = page.getByTestId("left-sidebar").filter({ visible: true }).first();
      await expect(workspaceRow(page, mock.workspaceId).first()).toBeVisible({ timeout: 30_000 });
      await expect(sidebar.locator('[data-testid^="workspace-tab-"]')).toHaveCount(0);
      await expect(sidebar.locator('[data-testid^="sidebar-agent-row-"]')).toHaveCount(0);
      await expect(sidebar.locator('[data-testid^="sidebar-terminal-row-"]')).toHaveCount(0);
    } finally {
      await mock.cleanup();
    }
  });

  test("the sidebar shows only workspace rows and moves a single row when its status changes", async ({
    page,
  }) => {
    const idleProject = await seedWorkspace({ repoPrefix: "model-b-status-idle-" });
    const activeMock = await seedMockAgentWorkspace({
      repoPrefix: "model-b-status-active-",
      title: "Working workspace",
      initialPrompt: "stay busy",
      model: "one-minute-stream",
    });

    try {
      await gotoAppShell(page);
      await waitForSidebarHydration(page);
      await expect(workspaceRow(page, idleProject.workspaceId)).toBeVisible({ timeout: 30_000 });

      const sidebar = page.getByTestId("left-sidebar").filter({ visible: true }).first();

      // The idle workspace lands in the Done bucket; the busy mock-agent workspace
      // lands in the Working bucket. Each workspace is bucketed independently.
      await expect(page.getByTestId("sidebar-status-group-done")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("sidebar-status-group-running")).toBeVisible({
        timeout: 60_000,
      });
      await expect(workspaceRow(page, idleProject.workspaceId).first()).toBeVisible({
        timeout: 30_000,
      });
      await expect(workspaceRow(page, activeMock.workspaceId).first()).toBeVisible({
        timeout: 60_000,
      });
      await expect(workspaceRow(page, idleProject.workspaceId).first()).toHaveAccessibleName(
        `${idleProject.projectDisplayName}, ${idleProject.workspaceName}`,
      );
      await expect(workspaceRow(page, activeMock.workspaceId).first()).toHaveAccessibleName(
        /Working$/,
      );

      // Only workspace rows are shown — no tab/agent/terminal leaves leak into
      // the status view.
      await expect(sidebar.locator('[data-testid^="workspace-tab-"]')).toHaveCount(0);

      // The sidebar has no project grouping, so each row leads its subtitle
      // with the project's icon to keep projects distinguishable.
      for (const workspaceId of [idleProject.workspaceId, activeMock.workspaceId]) {
        await expect(
          page.getByTestId(`sidebar-row-project-icon-${getServerId()}:${workspaceId}`).first(),
        ).toBeVisible({ timeout: 60_000 });
      }

      // The busy workspace is grouped under Working, the idle one under Done:
      // changing one workspace's status moved only that row.
      const workingRows = page.getByTestId("sidebar-status-group-rows-running");
      const doneRows = page.getByTestId("sidebar-status-group-rows-done");
      await expect(
        workingRows.getByTestId(`sidebar-workspace-row-${getServerId()}:${activeMock.workspaceId}`),
      ).toBeVisible({ timeout: 60_000 });
      await expect(
        doneRows.getByTestId(`sidebar-workspace-row-${getServerId()}:${idleProject.workspaceId}`),
      ).toBeVisible({ timeout: 30_000 });
      // The busy workspace is NOT also sitting in the Done bucket — only its own
      // row moved.
      await expect(
        doneRows.getByTestId(`sidebar-workspace-row-${getServerId()}:${activeMock.workspaceId}`),
      ).toHaveCount(0);
    } finally {
      await idleProject.cleanup();
      await activeMock.cleanup();
    }
  });

  test("Working, Scheduled and Archived stay pinned to the bottom while the list scrolls behind them", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 560 });
    const idleProject = await seedWorkspace({ repoPrefix: "model-b-drawers-idle-" });
    const activeMock = await seedMockAgentWorkspace({
      repoPrefix: "model-b-drawers-active-",
      title: "Working workspace",
      initialPrompt: "stay busy",
      model: "thirty-minute-stream",
    });
    const archivedMock = await seedMockAgentWorkspace({
      repoPrefix: "model-b-drawers-archived-",
      title: "Archived workspace",
      initialPrompt: "finish quickly",
    });

    try {
      // Enough Done rows that the list is taller than the sidebar.
      for (let i = 0; i < 12; i++) await seedSecondWorkspace(idleProject, `Done ${i + 1}`);
      await archivedMock.client.waitForFinish(archivedMock.agentId, 30_000);
      const archived = await archivedMock.client.archiveWorkspace(archivedMock.workspaceId);
      expect(archived.error).toBeNull();

      await gotoAppShell(page);
      await waitForSidebarHydration(page);

      const list = page.getByTestId("sidebar-status-list-scroll").filter({ visible: true }).first();
      const drawers = page.getByTestId("sidebar-drawers").filter({ visible: true }).first();
      const workingHeader = page.getByTestId("sidebar-status-group-running").first();
      const workingRows = page.getByTestId("sidebar-running-rows-scroll").first();
      const activeRowTestId = `sidebar-workspace-row-${getServerId()}:${activeMock.workspaceId}`;
      await expect(workingRows.getByTestId(activeRowTestId)).toBeVisible({ timeout: 60_000 });
      await expect(drawers.getByTestId("sidebar-status-group-archived")).toBeVisible({
        timeout: 30_000,
      });

      // The stack ends where the list does, and the list scrolls behind it.
      const listBox = await list.boundingBox();
      const drawersBox = await drawers.boundingBox();
      expect(listBox && drawersBox).toBeTruthy();
      expect(
        Math.abs(listBox!.y + listBox!.height - (drawersBox!.y + drawersBox!.height)),
      ).toBeLessThan(2);
      expect(await list.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);

      // Scrolled to the end, all Done rows are rendered with no Show more toggle and the last row
      // clears the stack.
      const doneRows = page.getByTestId("sidebar-status-group-rows-done").first();
      await expect(page.getByTestId("sidebar-status-group-show-more-done")).toHaveCount(0);
      await expect(doneRows.locator('[data-testid^="sidebar-workspace-row-"]')).toHaveCount(13);
      await expect
        .poll(async () => {
          await page.mouse.move(listBox!.x + 100, listBox!.y + 40);
          await page.mouse.wheel(0, 2000);
          const rows = await doneRows.boundingBox();
          const stack = await drawers.boundingBox();
          return rows && stack ? rows.y + rows.height <= stack.y + 1 : false;
        })
        .toBe(true);

      // Working collapses to its header like the other drawers, and keeps the workspace you're on.
      await workingRows.getByTestId(activeRowTestId).click();
      await workingHeader.click();
      await expect(workingRows).toBeHidden();
      await expect(
        page
          .getByTestId("sidebar-status-group-collapsed-rows-running")
          .first()
          .getByTestId(activeRowTestId),
      ).toBeVisible();
      await workingHeader.click();
      await expect(workingRows).toBeVisible();

      // Opening Archived leaves Working open.
      await expandArchivedGroup(page);
      await expect(workingRows).toBeVisible();
    } finally {
      await idleProject.cleanup();
      await activeMock.cleanup();
      await archivedMock.cleanup();
    }
  });
});
