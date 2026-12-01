import { expect, test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { seedWorkspace } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";
import { openSettingsSection } from "../support/helpers/settings";

test("shows mode and separate light and dark theme pickers", async ({ page }, testInfo) => {
  await page.goto("/settings");
  await expect(page.getByTestId("settings-sidebar")).toBeVisible();
  await openSettingsSection(page, "appearance");

  const modeGroup = page.getByTestId("theme-mode-options");
  await expect(modeGroup.getByRole("button", { name: "System", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const lightGroup = page.getByRole("radiogroup", { name: "Light theme" });
  const darkGroup = page.getByRole("radiogroup", { name: "Dark theme" });
  await expect(lightGroup.getByRole("radio", { name: "Light", exact: true })).toBeChecked();
  await expect(darkGroup.getByRole("radio", { name: "Dark", exact: true })).toBeChecked();
  await expect(darkGroup.getByRole("radio", { name: "Pure black", exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("appearance-theme-picker.png"),
    fullPage: true,
  });
});

test("uses the selected dark theme when System mode switches to dark", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByTestId("settings-sidebar")).toBeVisible();
  await openSettingsSection(page, "appearance");

  const sectionTitle = page.getByText("Theme", { exact: true }).first();
  const modeGroup = page.getByTestId("theme-mode-options");
  const darkGroup = page.getByRole("radiogroup", { name: "Dark theme" });

  // Light theme's foregroundMuted is #71717a; Midnight's is #9a9db0.
  await expect(sectionTitle).toHaveCSS("color", "rgb(113, 113, 122)");

  // Picking a dark theme while in System mode keeps System active and waits for dark mode.
  await darkGroup.getByRole("radio", { name: "Midnight", exact: true }).click();
  await expect(darkGroup.getByRole("radio", { name: "Midnight", exact: true })).toBeChecked();
  await expect(modeGroup.getByRole("button", { name: "System", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(sectionTitle).toHaveCSS("color", "rgb(113, 113, 122)");

  // Switching OS appearance to dark activates the chosen Midnight theme.
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(sectionTitle).toHaveCSS("color", "rgb(154, 157, 176)");

  // Locking to Light overrides OS dark mode; returning to System follows OS dark/light again.
  await modeGroup.getByRole("button", { name: "Light", exact: true }).click();
  await expect(sectionTitle).toHaveCSS("color", "rgb(113, 113, 122)");
  await modeGroup.getByRole("button", { name: "System", exact: true }).click();
  await expect(sectionTitle).toHaveCSS("color", "rgb(154, 157, 176)");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(sectionTitle).toHaveCSS("color", "rgb(113, 113, 122)");
});

test("keeps the selected workspace visible in Light", async ({ page }, testInfo) => {
  const workspace = await seedWorkspace({
    repoPrefix: "light-selected-workspace-",
    title: "Selected workspace",
  });

  try {
    await page.addInitScript(() => {
      localStorage.setItem("@paseo:app-settings", JSON.stringify({ theme: "light" }));
    });
    await gotoAppShell(page);

    const row = page.getByTestId(`sidebar-workspace-row-${getServerId()}:${workspace.workspaceId}`);
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.click();

    await expect(row).toHaveAttribute("aria-selected", "true");
    await expect(row).toHaveCSS("background-color", "rgb(212, 212, 213)");
    await page.screenshot({
      path: testInfo.outputPath("light-selected-workspace.png"),
      fullPage: true,
    });
  } finally {
    await workspace.cleanup();
  }
});

test("keeps the selected workspace visible in Pure black", async ({ page }, testInfo) => {
  const workspace = await seedWorkspace({
    repoPrefix: "pure-black-selected-workspace-",
    title: "Selected workspace",
  });

  try {
    await page.addInitScript(() => {
      localStorage.setItem("@paseo:app-settings", JSON.stringify({ theme: "pureBlack" }));
    });
    await gotoAppShell(page);

    const row = page.getByTestId(`sidebar-workspace-row-${getServerId()}:${workspace.workspaceId}`);
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.click();

    await expect(row).toHaveAttribute("aria-selected", "true");
    await expect(row).toHaveCSS("background-color", "rgb(29, 29, 29)");
    await page.screenshot({
      path: testInfo.outputPath("pure-black-selected-workspace.png"),
      fullPage: true,
    });
  } finally {
    await workspace.cleanup();
  }
});

test("applies the interface font size to settings text", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("@paseo:app-settings", JSON.stringify({ uiBaseFontSize: 21 }));
  });
  await page.goto("/settings");
  await expect(page.getByTestId("settings-sidebar")).toBeVisible();
  await openSettingsSection(page, "appearance");

  const sectionTitle = page.getByText("Theme", { exact: true }).first();
  await expect(sectionTitle).toHaveCSS("font-size", "18px");

  const interfaceSizeInput = page.getByLabel("Interface font size");
  const contentSizeInput = page.getByLabel("Content font size");
  await expect(interfaceSizeInput).toHaveValue("21");
  await expect(contentSizeInput).toHaveValue("21");
  await interfaceSizeInput.fill("12");
  await interfaceSizeInput.press("Tab");

  await expect(interfaceSizeInput).toHaveValue("12");
  await expect(contentSizeInput).toHaveValue("21");
  await expect(sectionTitle).toHaveCSS("font-size", "10px");
});
