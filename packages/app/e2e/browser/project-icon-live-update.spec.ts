import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { seedWorkspace } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";
import { waitForSidebarHydration } from "../support/helpers/workspace-ui";

const ICON_A_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">',
  '<rect width="32" height="32" rx="7" fill="#2563eb"/>',
  '<circle cx="14" cy="14" r="6" fill="none" stroke="#ffffff" stroke-width="3"/>',
  '<line x1="18.5" y1="18.5" x2="25" y2="25" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>',
  "</svg>",
].join("");

const ICON_B_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">',
  '<rect width="32" height="32" rx="7" fill="#16a34a"/>',
  '<polyline points="9,16 14,21 23,11" fill="none" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>',
  "</svg>",
].join("");

const ICON_A_URI = `data:image/svg+xml;base64,${Buffer.from(ICON_A_SVG).toString("base64")}`;
const ICON_B_URI = `data:image/svg+xml;base64,${Buffer.from(ICON_B_SVG).toString("base64")}`;

test("sidebar project icon updates live without reloading when an icon is created, edited, and removed", async ({
  page,
}) => {
  const seeded = await seedWorkspace({ repoPrefix: "live-icon-" });

  try {
    await gotoAppShell(page);
    await waitForSidebarHydration(page);

    const iconSlot = page
      .getByTestId(`sidebar-row-project-icon-${getServerId()}:${seeded.workspaceId}`)
      .first();
    await expect(iconSlot).toBeVisible({ timeout: 30_000 });
    await expect(iconSlot.locator("img")).toHaveCount(0);

    await page.evaluate(() => {
      (window as unknown as Record<string, unknown>).__paseoLiveIconNoReload = true;
    });

    const publicDir = path.join(seeded.repoPath, "public");
    const iconFile = path.join(publicDir, "favicon.svg");
    await mkdir(publicDir, { recursive: true });
    await writeFile(iconFile, ICON_A_SVG);

    const img = iconSlot.locator("img");
    await expect(img).toHaveAttribute("src", ICON_A_URI, { timeout: 15_000 });

    await writeFile(iconFile, ICON_B_SVG);
    await expect(img).toHaveAttribute("src", ICON_B_URI, { timeout: 15_000 });

    await unlink(iconFile);
    await expect(iconSlot.locator("img")).toHaveCount(0, { timeout: 15_000 });

    const stayedSamePage = await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__paseoLiveIconNoReload === true,
    );
    expect(stayedSamePage).toBe(true);
  } finally {
    await seeded.cleanup();
  }
});
