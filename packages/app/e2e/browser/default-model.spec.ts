import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { expect, test } from "../support/fixtures";
import { gotoAppShell, openSettings } from "../support/helpers/app";
import { projectEquivalenceViewKey } from "../support/helpers/project-view-key";
import { seedWorkspace } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";
import { openHostSection, openSettingsHost } from "../support/helpers/settings";
import { openNewScheduleSheetFromSidebar } from "../support/helpers/sidebar-scheduled";
import { waitForSidebarHydration } from "../support/helpers/workspace-ui";

test.describe("Host default model", () => {
  test("configures host default model in settings and defaults new schedules to it", async ({
    page,
  }) => {
    const serverId = getServerId();
    const seeded = await seedWorkspace({ repoPrefix: "default-model-", git: false });
    const scheduleName = `Default schedule ${Date.now()}`;
    const client = seeded.client as unknown as DaemonClient;
    try {
      await gotoAppShell(page);
      await openSettings(page);
      await openSettingsHost(page, serverId);
      await openHostSection(page, serverId, "providers");

      const defaultModelCard = page.getByTestId("host-page-default-model-card");
      await expect(defaultModelCard).toBeVisible({ timeout: 20_000 });

      await defaultModelCard.getByTestId("combined-model-selector").click();
      const popup = page.getByTestId("combobox-desktop-container");
      await expect(popup).toBeVisible({ timeout: 20_000 });
      await popup.getByPlaceholder(/search/i).fill("Ten second stream");
      await popup
        .getByText(/^Ten second stream$/i)
        .first()
        .click();
      await expect(popup).toHaveCount(0, { timeout: 20_000 });

      const thinkingTrigger = page.getByTestId("host-default-model-thinking-trigger");
      await expect(thinkingTrigger).toBeVisible({ timeout: 20_000 });
      await thinkingTrigger.click();
      await page.getByTestId("host-default-model-thinking-option-high").click();
      await expect(thinkingTrigger).toContainText("High");

      const modeTrigger = page.getByTestId("host-default-model-mode-trigger");
      await expect(modeTrigger).toBeVisible({ timeout: 20_000 });

      await expect(async () => {
        const daemonConfig = await client.getDaemonConfig();
        expect(daemonConfig.config.defaultModel).toEqual({
          provider: "mock",
          model: "ten-second-stream",
          thinkingOptionId: "high",
          modeId: "load-test",
        });
      }).toPass({ timeout: 15_000 });

      // New schedule defaults to the host default model and omits provider on save.
      await gotoAppShell(page);
      await waitForSidebarHydration(page);
      await openNewScheduleSheetFromSidebar(page);
      await page.getByRole("button", { name: /select project/i }).click();
      await page
        .getByTestId(`schedule-project-option-${projectEquivalenceViewKey(seeded.projectKey)}`)
        .click();

      const modelTrigger = page.getByTestId("schedule-model-trigger");
      await expect(modelTrigger).toContainText("Default (Ten second stream · High · Load test)", {
        timeout: 20_000,
      });
      await expect(page.getByTestId("schedule-thinking-trigger")).toHaveCount(0);
      await expect(page.getByTestId("schedule-mode-trigger")).toHaveCount(0);

      await page.getByLabel("Schedule name").fill(scheduleName);
      await page.getByLabel("Prompt").fill("Check status using host default.");
      await page.getByRole("button", { name: "Create schedule" }).click();
      await expect(page.getByTestId("schedule-form-sheet")).toHaveCount(0, { timeout: 20_000 });

      const list = await client.scheduleList();
      const created = list.schedules.find((candidate) => candidate.name === scheduleName);
      expect(created?.target).toEqual(
        expect.objectContaining({
          type: "new-agent",
          config: expect.objectContaining({ cwd: seeded.repoPath }),
        }),
      );
      if (created?.target.type === "new-agent") {
        expect(created.target.config.provider).toBeUndefined();
      }

      // Clean up schedule and host default model.
      if (created) {
        await client.scheduleDelete({ id: created.id }).catch(() => undefined);
      }
      await client.patchDaemonConfig({ defaultModel: null });
    } finally {
      await client.patchDaemonConfig({ defaultModel: null }).catch(() => undefined);
      await seeded.cleanup();
    }
  });
});
