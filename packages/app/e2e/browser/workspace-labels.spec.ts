import { expect, test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { getServerId } from "../support/helpers/server-id";
import { connectSeedClient, seedWorkspace } from "../support/helpers/seed-client";
import { waitForSidebarHydration } from "../support/helpers/workspace-ui";
import { daemonWsRoutePattern } from "../support/helpers/daemon-port";

interface SessionEnvelope {
  type?: string;
  message?: { type?: string; requestId?: string };
}

async function readWorkspaceLabels(seeded: Awaited<ReturnType<typeof seedWorkspace>>) {
  const workspaces = await seeded.client.fetchWorkspaces();
  for (const workspace of workspaces.entries) {
    if (workspace.id === seeded.workspaceId) return workspace.labels?.slice().sort();
  }
  return undefined;
}

async function installWorkspaceLabelMutationFailure(page: import("@playwright/test").Page) {
  let failNextAssignment = false;
  let failNextUpdate = false;
  await page.routeWebSocket(daemonWsRoutePattern(), (browser) => {
    const server = browser.connectToServer();
    browser.onMessage((message) => {
      const raw = typeof message === "string" ? message : message.toString("utf8");
      let envelope: SessionEnvelope | null = null;
      try {
        envelope = JSON.parse(raw) as SessionEnvelope;
      } catch {
        server.send(message);
        return;
      }
      const request = envelope?.type === "session" ? envelope.message : null;
      const failing =
        (failNextAssignment && request?.type === "workspace.label.assignment.set.request") ||
        (failNextUpdate && request?.type === "workspace.label.update.request");
      if (failing && request?.type && request.requestId) {
        failNextAssignment = false;
        failNextUpdate = false;
        browser.send(
          JSON.stringify({
            type: "session",
            message: {
              type: "rpc_error",
              payload: {
                requestId: request.requestId,
                requestType: request.type,
                error: "Injected label mutation failure.",
                code: "handler_error",
              },
            },
          }),
        );
        return;
      }
      server.send(message);
    });
    server.onMessage((message) => browser.send(message));
  });
  return {
    failNextAssignment() {
      failNextAssignment = true;
    },
    failNextUpdate() {
      failNextUpdate = true;
    },
  };
}

function labelRow(page: import("@playwright/test").Page, name: string) {
  return page.getByTestId(`workspace-label-picker-row-${name}`);
}

async function expectAssigned(
  page: import("@playwright/test").Page,
  name: string,
  assigned: boolean,
) {
  await expect(labelRow(page, name)).toHaveAttribute("aria-checked", String(assigned));
}

async function openWorkspaceLabels(page: import("@playwright/test").Page, workspaceId: string) {
  const serverId = getServerId();
  const row = page.getByTestId(`sidebar-workspace-row-${serverId}:${workspaceId}`).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.hover();
  await page.getByTestId(`sidebar-workspace-kebab-${serverId}:${workspaceId}`).first().click();
  await page.getByTestId(`sidebar-workspace-menu-labels-${serverId}:${workspaceId}`).click();
  await expect(page.getByTestId("workspace-label-picker-create")).toBeVisible();
}

/**
 * Creating is its own page: the list is replaced by a name field and the swatches, and one row
 * commits. Picking a colour must not create anything on its own.
 */
async function createLabel(
  page: import("@playwright/test").Page,
  input: { workspaceId: string; name: string; color: string },
) {
  await openWorkspaceLabels(page, input.workspaceId);
  await page.getByTestId("workspace-label-picker-create").click();
  await expect(page.getByTestId("workspace-label-picker-create-name")).toBeVisible();
  await page.getByTestId("workspace-label-picker-create-name").fill(input.name);
  await page.getByTestId(`workspace-label-swatch-${input.color}`).click();
  await expect(page.getByTestId(`workspace-label-picker-row-${input.name}`)).toBeHidden();
  await page.getByTestId("workspace-label-picker-create-submit").click();
  await expectAssigned(page, input.name, true);
  await page.keyboard.press("Escape");
}

// The label filter and the label manager live in Settings > Sidebar.
async function openSidebarSettings(page: import("@playwright/test").Page) {
  await page.goto("/settings/sidebar");
  await expect(page.getByTestId("sidebar-label-filter-section")).toBeVisible({ timeout: 30_000 });
}

async function backToWorkspaces(page: import("@playwright/test").Page) {
  await page.getByTestId("settings-back-to-workspace").filter({ visible: true }).first().click();
  await expect(page.getByTestId("sidebar-label-filter-section")).toHaveCount(0);
}

function labelFilterToggle(page: import("@playwright/test").Page, option: string) {
  return page.getByTestId(`sidebar-label-filter-option-${option}-toggle`);
}

test.describe("Workspace labels", () => {
  test.describe.configure({ timeout: 180_000 });

  // Labels belong to the daemon, which every spec on this worker shares. These tests create
  // "Urgent" and expect it not to exist yet, and another spec leaves one behind.
  test.beforeEach(async () => {
    const client = await connectSeedClient();
    try {
      const { labels } = await client.listWorkspaceLabels();
      for (const label of labels) await client.deleteWorkspaceLabel({ name: label.name });
    } finally {
      await client.close();
    }
  });

  test("a label filter that matches nothing can be cleared from the sidebar", async ({ page }) => {
    const seeded = await seedWorkspace({ repoPrefix: "workspace-labels-no-matches-" });
    try {
      await seeded.client.setWorkspaceLabel({
        workspaceId: seeded.workspaceId,
        label: { name: "Unused", color: "red" },
        assigned: true,
      });
      await seeded.client.setWorkspaceLabel({
        workspaceId: seeded.workspaceId,
        label: { name: "Unused", color: "red" },
        assigned: false,
      });
      await gotoAppShell(page);
      await openSidebarSettings(page);
      // Clear only exists once something is filtered, so the row has to be selected first.
      await expect(page.getByTestId("sidebar-label-filter-clear")).toBeHidden();
      await labelFilterToggle(page, "Unused").click();
      await expect(page.getByTestId("sidebar-label-filter-clear")).toBeVisible();
      await backToWorkspaces(page);

      // A sidebar the filter empties says so and offers to clear it in place.
      const emptyState = page.getByTestId("sidebar-filter-empty-state").filter({ visible: true });
      await expect(emptyState).toContainText("No workspaces match");
      await emptyState.getByRole("button", { name: "Clear filters" }).click();
      await expect(
        page.getByTestId(`sidebar-workspace-row-${getServerId()}:${seeded.workspaceId}`),
      ).toBeVisible();
    } finally {
      await seeded.cleanup();
    }
  });

  test("creates, multi-assigns, filters, groups, and edits against the daemon", async ({
    page,
  }) => {
    const seeded = await seedWorkspace({ repoPrefix: "workspace-labels-" });
    const unlabelled = await seedWorkspace({ repoPrefix: "workspace-labels-unlabelled-" });
    try {
      const mutationFailure = await installWorkspaceLabelMutationFailure(page);
      await gotoAppShell(page);
      await createLabel(page, { workspaceId: seeded.workspaceId, name: "Urgent", color: "red" });
      await createLabel(page, {
        workspaceId: seeded.workspaceId,
        name: "Frontend",
        color: "sky",
      });

      await test.step("every press toggles and the picker stays open", async () => {
        await openWorkspaceLabels(page, seeded.workspaceId);
        await labelRow(page, "Urgent").click();
        await expectAssigned(page, "Urgent", false);
        await labelRow(page, "Frontend").click();
        await expectAssigned(page, "Frontend", false);
        await labelRow(page, "Urgent").click();
        await labelRow(page, "Frontend").click();
        await expectAssigned(page, "Urgent", true);
        await expectAssigned(page, "Frontend", true);
        // Four toggles in, the page it started on is still the page it is on.
        await expect(page.getByTestId("workspace-label-picker-create")).toBeVisible();
        await page.keyboard.press("Escape");

        await expect.poll(readWorkspaceLabels.bind(null, seeded)).toEqual(["Frontend", "Urgent"]);
      });

      await test.step("a rejected assignment leaves the row alone and says why", async () => {
        await openWorkspaceLabels(page, seeded.workspaceId);
        mutationFailure.failNextAssignment();
        await labelRow(page, "Urgent").click();
        await expect(page.getByTestId("workspace-label-picker-error")).toContainText(
          "Injected label mutation failure.",
        );
        await expectAssigned(page, "Urgent", true);
        await page.keyboard.press("Escape");
      });

      await test.step("a label filter narrows the sidebar and clears", async () => {
        const labelledRow = page.getByTestId(
          `sidebar-workspace-row-${getServerId()}:${seeded.workspaceId}`,
        );
        const unlabelledRow = page.getByTestId(
          `sidebar-workspace-row-${getServerId()}:${unlabelled.workspaceId}`,
        );
        const urgent = labelFilterToggle(page, "Urgent");
        const frontend = labelFilterToggle(page, "Frontend");
        const unlabelledLabel = labelFilterToggle(page, "unlabelled");

        await openSidebarSettings(page);
        await urgent.click();
        await expect(urgent).toHaveAttribute("aria-checked", "true");
        await backToWorkspaces(page);
        await expect(labelledRow).toBeVisible();
        await expect(unlabelledRow).toBeHidden();

        // Unlabelled is a first-class filter option.
        await openSidebarSettings(page);
        await urgent.click();
        await unlabelledLabel.click();
        await backToWorkspaces(page);
        await expect(labelledRow).toBeHidden();
        await expect(unlabelledRow).toBeVisible();

        // Selection is deliberately OR-only: labels and Unlabelled together include both rows.
        await openSidebarSettings(page);
        await urgent.click();
        await backToWorkspaces(page);
        await expect(labelledRow).toBeVisible();
        await expect(unlabelledRow).toBeVisible();

        // Clear switches every option off and restores the complete sidebar.
        await openSidebarSettings(page);
        await page.getByTestId("sidebar-label-filter-clear").click();
        await expect(page.getByTestId("sidebar-label-filter-clear")).toBeHidden();
        await expect(urgent).toHaveAttribute("aria-checked", "false");
        await expect(frontend).toHaveAttribute("aria-checked", "false");
        await expect(unlabelledLabel).toHaveAttribute("aria-checked", "false");
        await backToWorkspaces(page);
        await expect(labelledRow).toBeVisible();
        await expect(unlabelledRow).toBeVisible();
      });

      await test.step("editing a label is one operation and preserves its assignments", async () => {
        await openSidebarSettings(page);
        await page.getByTestId("sidebar-label-manage").click();
        await expect(page.getByText("Manage labels", { exact: true })).toBeVisible();

        await page.getByTestId("workspace-label-manager-search").fill("urg");
        await expect(page.getByTestId("workspace-label-manager-label-Frontend")).toBeHidden();
        await page.getByTestId("workspace-label-manager-search").fill("");
        await expect(page.getByTestId("workspace-label-manager-label-Frontend")).toBeVisible();

        // A row is a label, not a button that swaps the surface — the pencil opens the edit, and
        // it is only reachable once the row is hovered, the way it is only visible then.
        await page.getByTestId("workspace-label-manager-label-Urgent").hover();
        await page.getByTestId("workspace-label-manager-edit-Urgent").click();
        // Phase 1's swatch names a colour by itself; the old "{{color}} label color" string is
        // no longer rendered anywhere.
        await expect(page.getByRole("radio", { name: "Red" })).toBeChecked();
        await expect(page.getByRole("radio", { name: "Sky" })).not.toBeChecked();

        await page.getByTestId("workspace-label-manager-name").fill("Priority");
        await page.getByRole("radio", { name: "Amber" }).click();
        // Picking a colour picks a colour: nothing has left for the host yet.
        await expect(page.getByTestId("workspace-label-manager-save")).toBeVisible();

        mutationFailure.failNextUpdate();
        await page.getByTestId("workspace-label-manager-save").click();
        await expect(page.getByTestId("workspace-label-manager-error")).toContainText(
          "Injected label mutation failure.",
        );
        // Nothing half-applied: the view is still open on the draft exactly as typed.
        await expect(page.getByTestId("workspace-label-manager-name")).toHaveValue("Priority");
        await expect(page.getByRole("radio", { name: "Amber" })).toBeChecked();

        await page.getByTestId("workspace-label-manager-save").click();
        await expect(page.getByTestId("workspace-label-manager-label-Priority")).toBeVisible();
        await expect(page.getByTestId("workspace-label-manager-label-Urgent")).toBeHidden();
        await expect.poll(readWorkspaceLabels.bind(null, seeded)).toEqual(["Frontend", "Priority"]);
      });

      await test.step("a rejected creation keeps the draft and retries in place", async () => {
        await page.keyboard.press("Escape");
        await backToWorkspaces(page);
        await openWorkspaceLabels(page, seeded.workspaceId);
        await page.getByTestId("workspace-label-picker-create").click();
        await page.getByTestId("workspace-label-picker-create-name").fill("Retry");
        mutationFailure.failNextAssignment();
        await page.getByTestId("workspace-label-picker-create-submit").click();
        await expect(page.getByTestId("workspace-label-picker-error")).toContainText(
          "Injected label mutation failure.",
        );
        await expect(page.getByTestId("workspace-label-picker-create-name")).toHaveValue("Retry");

        await page.getByTestId("workspace-label-picker-create-submit").click();
        await expectAssigned(page, "Retry", true);
        await page.keyboard.press("Escape");
      });
    } finally {
      await unlabelled.cleanup();
      await seeded.cleanup();
    }
  });

  test.describe("compact picker", () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test("toggles in place and pushes the create page over the list", async ({ page }) => {
      const seeded = await seedWorkspace({ repoPrefix: "workspace-labels-touch-" });
      try {
        await seeded.client.setWorkspaceLabel({
          workspaceId: seeded.workspaceId,
          label: { name: "Touch", color: "red" },
          assigned: true,
        });
        await gotoAppShell(page);
        await page.getByRole("button", { name: "Open menu", exact: true }).click();
        await waitForSidebarHydration(page);

        const serverId = getServerId();
        await page.getByTestId(`sidebar-workspace-kebab-${serverId}:${seeded.workspaceId}`).click();
        await page
          .getByTestId(`sidebar-workspace-menu-labels-${serverId}:${seeded.workspaceId}`)
          .tap();
        await expectAssigned(page, "Touch", true);

        await labelRow(page, "Touch").tap();
        await expectAssigned(page, "Touch", false);
        await expect(page.getByTestId("workspace-label-picker-create")).toBeVisible();

        // The pushed page replaces the list rather than unfolding under it.
        await page.getByTestId("workspace-label-picker-create").tap();
        await expect(page.getByTestId("workspace-label-picker-create-name")).toBeVisible();
        await expect(labelRow(page, "Touch")).toBeHidden();
        await page.getByTestId("workspace-label-picker-create-name").fill("Handheld");
        await page.getByTestId("workspace-label-swatch-emerald").tap();
        await page.getByTestId("workspace-label-picker-create-submit").tap();

        await expectAssigned(page, "Handheld", true);
        await expectAssigned(page, "Touch", false);
      } finally {
        await seeded.cleanup();
      }
    });
  });
});
