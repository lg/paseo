import { expect, test, type Page } from "@playwright/test";
import { openChangesPanel } from "./branch-switcher";

// This fork shows an archived workspace's agent with the recovery action in place of the composer,
// and the plain "Workspace archived" screen only when no agent is opened. The action is in both.
export async function restoreArchivedWorkspace(page: Page): Promise<void> {
  await expect(page.getByTestId("workspace-recovery-action")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByTestId("workspace-recovery-action")).toHaveCount(0, {
    timeout: 30_000,
  });
}

/** The Archived group starts collapsed, with its rows mounted but hidden. */
export async function expandArchivedGroup(page: Page): Promise<void> {
  const header = page
    .getByTestId("sidebar-status-group-archived")
    .filter({ visible: true })
    .first();
  await expect(header).toBeVisible({ timeout: 30_000 });
  const rows = page.getByTestId("sidebar-archived-rows-scroll").filter({ visible: true });
  if ((await rows.count()) === 0) await header.click();
  await expect(rows.first()).toBeVisible({ timeout: 30_000 });
}

export function archivedWorkspaceRow(page: Page, serverId: string, workspaceId: string) {
  return page
    .getByTestId(`sidebar-archived-row-${serverId}:${workspaceId}`)
    .filter({ visible: true })
    .first();
}

export async function openArchivedWorkspaceRow(
  page: Page,
  serverId: string,
  workspaceId: string,
): Promise<void> {
  await expandArchivedGroup(page);
  await archivedWorkspaceRow(page, serverId, workspaceId).click();
}

export async function restoreWorkspaceFromArchived(
  page: Page,
  serverId: string,
  workspaceId: string,
): Promise<void> {
  await openArchivedWorkspaceRow(page, serverId, workspaceId);
  await restoreArchivedWorkspace(page);
}

export async function expectCommittedFile(page: Page, filename: string): Promise<void> {
  await openChangesPanel(page);
  await expect(page.getByText(filename, { exact: true }).filter({ visible: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByText("No changes to display", { exact: true }).filter({ visible: true }),
  ).toHaveCount(0);
}

export async function expectCommittedFileAfterReload(page: Page, filename: string): Promise<void> {
  await test.step("See the committed file immediately after Restore", async () => {
    await expectCommittedFile(page, filename);
  });
  await test.step("Reload and see the same committed file", async () => {
    await page.reload();
    await expectCommittedFile(page, filename);
  });
}
