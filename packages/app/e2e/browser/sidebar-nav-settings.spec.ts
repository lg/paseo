import { expect, test } from "../support/fixtures";
import type { Page } from "@playwright/test";
import { openAddProjectFlow, addProjectFlow } from "../support/helpers/add-project-flow";
import { gotoAppShell } from "../support/helpers/app";
import { SHOWCASE_PLUGIN_ID, installSidebarPlugins } from "../support/helpers/plugin-sidebar-items";
import {
  expectCompactSidebarOpen,
  expectFooterIconRow,
  expectFooterSeparator,
  hoverFooterAddProject,
  footerScreenshot,
  expectFooterItemHidden,
  expectFooterOrder,
  expectFooterSettingsKeys,
  leaveSettings,
  openCompactSidebar,
  openSidebarNavSettings,
  seedSidebarFooterPreferences,
  setFooterItemVisible,
} from "../support/helpers/sidebar-nav-settings";

async function showDeveloperToast(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.getElementById("error-toast")?.remove();
    const toast = document.createElement("div");
    toast.id = "error-toast";
    toast.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:white";
    // Expo renders its unnamed dismiss button in an open shadow root.
    const button = document.createElement("button");
    button.style.cssText = "width:24px;height:24px";
    button.addEventListener("click", () => toast.remove());
    toast.attachShadow({ mode: "open" }).appendChild(button);
    document.body.appendChild(toast);
  });
}

test("developer toasts leave concurrent sidebar layout checks uninterrupted", async ({ page }) => {
  await gotoAppShell(page);
  await showDeveloperToast(page);
  await expectFooterIconRow(page);
  await expect(page.locator("#error-toast")).toBeHidden();
});

test("fixed footer line keeps its four icons, Help and Settings at the end", async ({ page }) => {
  test.setTimeout(120_000);
  await seedSidebarFooterPreferences(page, [{ key: "add-project", visible: false }]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoAppShell(page);
  await expectFooterIconRow(page);
  await expectFooterSeparator(page, false);
  await footerScreenshot(page, "footer-desktop");
  await hoverFooterAddProject(page);
  await footerScreenshot(page, "footer-desktop-add-project-tooltip");
  await openAddProjectFlow(page);
  await page.keyboard.press("Escape");
  await expect(addProjectFlow(page)).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await openCompactSidebar(page);
  await expectFooterSeparator(page, false);
  await expectFooterIconRow(page);
  await footerScreenshot(page, "footer-compact");
  await page.locator('[data-testid="sidebar-add-project"]:visible').hover();
  await expect(page.getByTestId("sidebar-add-project-tooltip")).toHaveCount(0);
  await footerScreenshot(page, "footer-compact-add-project-hover");
  await openAddProjectFlow(page);
  await page.keyboard.press("Escape");
  await expect(addProjectFlow(page)).toBeHidden();
  await expectCompactSidebarOpen(page);
});

test("the sidebar has no built-in header rows and Settings lists none", async ({ page }) => {
  // New workspace and Search were built-in header rows; old settings still list them.
  await page.addInitScript((key) => {
    localStorage.setItem(
      key,
      JSON.stringify({
        sidebarNavItems: [
          { key: "new-workspace", visible: true },
          { key: "search", visible: true },
        ],
      }),
    );
  }, "@paseo:app-settings");
  await gotoAppShell(page);

  await expect(page.locator('[data-testid="sidebar-settings"]:visible')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId("sidebar-global-new-workspace")).toHaveCount(0);

  await openSidebarNavSettings(page);
  await expect(page.getByTestId("sidebar-nav-section-header")).toHaveCount(0);
});

test.describe("Sidebar footer rows in Appearance settings", () => {
  const syncKey = `plugin:${SHOWCASE_PLUGIN_ID}:sync`;
  const brokenKey = `plugin:${SHOWCASE_PLUGIN_ID}:broken`;
  let cleanup: () => Promise<void>;

  test.beforeEach(async () => {
    ({ cleanup } = await installSidebarPlugins());
  });

  test.afterEach(async () => {
    await cleanup();
  });

  test("owner hides footer rows; the icon row stays fixed", async ({ page }) => {
    test.setTimeout(120_000);
    // Keys for the fixed footer icon buttons and for removed rows are ignored.
    await seedSidebarFooterPreferences(page, [
      { key: "usage", visible: true },
      { key: "help", visible: false },
      { key: "hosts", visible: false },
      { key: "import", visible: false },
    ]);
    await gotoAppShell(page);

    await test.step("the Footer card lists only the footer rows", async () => {
      await openSidebarNavSettings(page);
      await expect(page.getByTestId("sidebar-nav-section-footer-info")).toHaveAccessibleName(
        "About Footer",
      );
      await expectFooterSettingsKeys(page, [syncKey, brokenKey]);
      await leaveSettings(page);
      await expectFooterOrder(page, [syncKey]);
      await expectFooterIconRow(page);
      await expectFooterSeparator(page, true);
    });

    await test.step("hiding every footer row removes Sync and the separator", async () => {
      await openSidebarNavSettings(page);
      await setFooterItemVisible(page, syncKey, false);
      // The broken item renders nothing, but it counts as a row until it is turned off.
      await setFooterItemVisible(page, brokenKey, false);
      await expectFooterSettingsKeys(page, [syncKey, brokenKey]);
      await leaveSettings(page);
      await expectFooterItemHidden(page, syncKey);
      await expectFooterIconRow(page);
      await expectFooterSeparator(page, false);
    });

    await test.step("the rows keep that shape across a reload", async () => {
      await page.reload();
      await expect(page.locator('[data-testid="sidebar-settings"]:visible')).toBeVisible({
        timeout: 30_000,
      });
      await expectFooterItemHidden(page, syncKey);
      await expectFooterIconRow(page);
      await expectFooterSeparator(page, false);
      await openSidebarNavSettings(page);
      await expectFooterSettingsKeys(page, [syncKey, brokenKey]);
    });
  });
});
