import path from "node:path";
import { existsSync } from "node:fs";
import { test, expect, type Page } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import {
  addProjectFlowInput,
  chooseAddProjectMethod,
  openAddProjectFlow,
} from "../support/helpers/add-project-flow";
import { expectOpenedProject } from "../support/helpers/project-picker-ui";
import { connectSeedClient, seedWorkspace } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";
import { createTempGitRepo } from "../support/helpers/workspace";
import {
  newWorkspaceMenuProjectButton,
  openNewWorkspaceMenu,
  waitForSidebarHydration,
} from "../support/helpers/workspace-ui";

function workspaceRowTestId(workspaceId: string): string {
  return `sidebar-workspace-row-${getServerId()}:${workspaceId}`;
}

async function archiveWorkspaceFromSidebar(page: Page, workspaceId: string): Promise<void> {
  const serverId = getServerId();
  const row = page.getByTestId(workspaceRowTestId(workspaceId));
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.hover();

  const kebab = page.getByTestId(`sidebar-workspace-kebab-${serverId}:${workspaceId}`);
  await expect(kebab).toBeVisible({ timeout: 10_000 });
  await kebab.click();

  const archiveItem = page.getByTestId(`sidebar-workspace-menu-archive-${serverId}:${workspaceId}`);
  await expect(archiveItem).toBeVisible({ timeout: 10_000 });
  await archiveItem.click();
}

// A project's button in the `+` menu at the top of the sidebar, keyed by host and project.
function launcherTestId(projectId: string): string {
  return `sidebar-project-launcher-${getServerId()}-${projectId}`;
}

async function expectProjectInNewWorkspaceMenu(page: Page, projectId: string): Promise<void> {
  const menu = await openNewWorkspaceMenu(page);
  await expect(menu.getByTestId(launcherTestId(projectId))).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
}

/** Adds the project through the picker and returns its id, read off its `+` menu button. */
async function addProjectFromPicker(page: Page, projectPath: string): Promise<string> {
  await openAddProjectFlow(page);
  await chooseAddProjectMethod(page, "directory-search");

  const input = addProjectFlowInput(page);
  await input.fill(projectPath);
  await page.keyboard.press("Enter");

  await waitForSidebarHydration(page);
  const menu = await openNewWorkspaceMenu(page);
  const button = newWorkspaceMenuProjectButton(menu, path.basename(projectPath));
  await expect(button).toBeVisible({ timeout: 30_000 });
  const testId = await button.getAttribute("data-testid");
  await page.keyboard.press("Escape");
  const prefix = `sidebar-project-launcher-${getServerId()}-`;
  expect(testId?.startsWith(prefix)).toBe(true);
  return testId!.slice(prefix.length);
}

// The workspace list replaces its loading skeleton once the host's directory has loaded, with or
// without projects.
async function waitForSidebarProjectListReady(page: Page): Promise<void> {
  await page
    .locator('[data-testid="sidebar-status-list-scroll"]')
    .filter({ visible: true })
    .first()
    .waitFor({ state: "visible", timeout: 60_000 });
}

test.describe("Project picker search", () => {
  test("opens a project from a fuzzy directory-name search", async ({
    page,
    projectPickerFixture,
  }) => {
    await gotoAppShell(page);
    await waitForSidebarProjectListReady(page);
    await openAddProjectFlow(page);
    await chooseAddProjectMethod(page, "directory-search");

    const input = addProjectFlowInput(page);
    await input.fill(projectPickerFixture.fuzzyQuery);

    const suggestion = page.getByText(projectPickerFixture.projectName, { exact: false }).first();
    await expect(suggestion).toBeVisible({ timeout: 30_000 });
    await suggestion.click();

    const projectId = await expectOpenedProject(page, projectPickerFixture.projectName);
    projectPickerFixture.rememberProjectId(projectId);
  });

  test("shows a loading state after typing while directory suggestions are pending", async ({
    page,
  }) => {
    await gotoAppShell(page);
    await waitForSidebarProjectListReady(page);
    await openAddProjectFlow(page);
    await chooseAddProjectMethod(page, "directory-search");

    const input = addProjectFlowInput(page);
    await input.fill("paseo-loading-state-no-match");

    await expect(page.getByText("Start typing a path", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Loading...", { exact: true })).toBeVisible();
  });
});

// A project stays in the `+` menu, where you start its next workspace, even with no workspaces
// left.
test.describe("Project with no workspaces persists", () => {
  test("adding a project puts it in the + menu with no workspaces", async ({ page }) => {
    const repo = await createTempGitRepo("empty-project-add-");
    const client = await connectSeedClient();
    let projectId: string | null = null;

    try {
      await gotoAppShell(page);
      await waitForSidebarProjectListReady(page);

      projectId = await addProjectFromPicker(page, repo.path);
      const workspaces = await client.fetchWorkspaces({ filter: { projectId } });
      expect(workspaces.entries).toEqual([]);
    } finally {
      if (projectId) {
        await client.removeProject(projectId).catch(() => undefined);
      }
      await client.close().catch(() => undefined);
      await repo.cleanup().catch(() => undefined);
    }
  });

  test("archiving the only workspace keeps the project with creation still reachable", async ({
    page,
  }) => {
    const workspace = await seedWorkspace({ repoPrefix: "empty-project-persists-" });

    try {
      const globalNewWorkspace = page.getByTestId("sidebar-global-new-workspace");

      await gotoAppShell(page);
      await waitForSidebarHydration(page);
      await expectProjectInNewWorkspaceMenu(page, workspace.projectId);
      const workspaceRow = page.getByTestId(workspaceRowTestId(workspace.workspaceId));
      await expect(workspaceRow).toBeVisible({
        timeout: 30_000,
      });
      await workspaceRow.click();
      await expect(page.getByTestId("changes-primary-cta")).toHaveCount(0);

      await archiveWorkspaceFromSidebar(page, workspace.workspaceId);

      await expect(page.getByTestId(workspaceRowTestId(workspace.workspaceId))).toHaveCount(0, {
        timeout: 30_000,
      });
      expect(existsSync(workspace.repoPath)).toBe(true);
      await expectProjectInNewWorkspaceMenu(page, workspace.projectId);
      await expect(globalNewWorkspace).toBeVisible({ timeout: 30_000 });

      // The project survives a reload after its last workspace is archived.
      await page.reload();
      await waitForSidebarHydration(page);
      await expectProjectInNewWorkspaceMenu(page, workspace.projectId);
    } finally {
      await workspace.cleanup();
    }
  });
});
