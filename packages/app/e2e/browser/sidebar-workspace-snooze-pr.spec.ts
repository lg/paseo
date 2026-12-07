import { execFileSync } from "node:child_process";
import type { DaemonClient as InternalDaemonClient } from "@getpaseo/client/internal/daemon-client";
import { expect, test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { connectDaemonClient } from "../support/helpers/daemon-client-loader";
import { createTempGithubRepo } from "../support/helpers/github-fixtures";
import { seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { getServerId } from "../support/helpers/server-id";
import {
  connectWorkspaceSetupClient,
  openProjectViaDaemon,
} from "../support/helpers/workspace-setup";

test.describe("Sidebar PR snooze", () => {
  test("snoozes an open PR workspace until merge and wakes it into Ready to review", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const seedClient = await connectWorkspaceSetupClient();
    const repoFixture = await createTempGithubRepo({
      category: "snooze-pr",
      prs: [
        {
          title: "Fix stacked sheet sizing",
          state: "open",
          checks: [{ context: "ci", state: "success" }],
        },
      ],
    });

    try {
      const pr = repoFixture.prs[0]!;
      const workspace = await openProjectViaDaemon(seedClient, pr.localPath);
      const key = `${getServerId()}:${workspace.id}`;

      await page.setViewportSize({ width: 960, height: 640 });
      await gotoAppShell(page);

      const doneGroup = page.getByTestId("sidebar-status-group-rows-done");
      const attentionGroup = page.getByTestId("sidebar-status-group-rows-attention");
      const row = doneGroup.getByTestId(`sidebar-workspace-row-${key}`);
      await expect(row).toBeVisible({ timeout: 30_000 });
      await expect(row.getByTestId("sidebar-workspace-checks-passed")).toBeVisible({
        timeout: 20_000,
      });

      await row.click({ button: "right" });
      const snoozeTrigger = page.getByTestId(`sidebar-workspace-menu-snooze-${key}`);
      await expect(snoozeTrigger).toBeVisible();
      await snoozeTrigger.hover();

      const untilPrItem = page.getByTestId("workspace-snooze-until-pr-update");
      await expect(untilPrItem).toBeVisible();
      await expect(untilPrItem).toContainText("Until PR updates");
      await expect(untilPrItem).toContainText(`#${pr.number}`);

      await untilPrItem.click();

      // Workspace leaves Done and appears inside the Scheduled drawer.
      await expect(doneGroup.getByTestId(`sidebar-workspace-row-${key}`)).toBeHidden({
        timeout: 15_000,
      });

      const scheduledToggle = page.getByTestId("sidebar-status-group-scheduled");
      await expect(scheduledToggle).toBeVisible();
      await scheduledToggle.click();

      const snoozedRow = page.getByTestId(`sidebar-snoozed-row-${key}`);
      await expect(snoozedRow).toBeVisible({ timeout: 10_000 });
      await expect(snoozedRow).toContainText("Waiting on PR");
      await expect(
        snoozedRow.getByRole("link", { name: new RegExp(`#${pr.number}`) }),
      ).toContainText(`#${pr.number}`);
      await expect(snoozedRow.getByTestId("sidebar-workspace-checks-passed")).toBeVisible();

      // Merge the PR in the local GitHub emulator.
      execFileSync("gh", ["pr", "merge", String(pr.number), "--merge"], {
        cwd: pr.localPath,
        stdio: "pipe",
      });

      // The next change-request poll wakes the workspace into Ready to review at the top.
      const wokenRow = attentionGroup.getByTestId(`sidebar-workspace-row-${key}`);
      await expect(wokenRow).toBeVisible({ timeout: 45_000 });
      await expect(wokenRow.getByTestId("sidebar-workspace-snooze-wake")).toContainText(
        "PR merged",
      );
      await expect(snoozedRow).toBeHidden();

      // Opening the workspace acknowledges the wake and moves it back to Done.
      await wokenRow.click();
      const restoredDoneRow = doneGroup.getByTestId(`sidebar-workspace-row-${key}`);
      await expect(restoredDoneRow).toBeVisible({
        timeout: 15_000,
      });
      await expect(restoredDoneRow.getByTestId("sidebar-workspace-snooze-wake")).toBeHidden();
      await expect(attentionGroup.getByTestId(`sidebar-workspace-row-${key}`)).toBeHidden();
    } finally {
      await repoFixture.cleanup().catch(() => undefined);
      await seedClient.close().catch(() => undefined);
    }
  });

  test("wakes a timed snooze into Ready to review with a wake cue and clears it when opened", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const seedClient = await connectWorkspaceSetupClient();
    const snoozeClient = await connectDaemonClient<
      Pick<InternalDaemonClient, "close" | "connect" | "setWorkspaceSnooze">
    >({ clientIdPrefix: "snooze-time-test" });
    const repoFixture = await createTempGithubRepo({
      category: "snooze-time",
      prs: [
        {
          title: "Timed snooze workspace",
          state: "open",
          checks: [],
        },
      ],
    });

    try {
      const pr = repoFixture.prs[0]!;
      const workspace = await openProjectViaDaemon(seedClient, pr.localPath);
      const key = `${getServerId()}:${workspace.id}`;

      await page.setViewportSize({ width: 960, height: 640 });
      await gotoAppShell(page);

      const doneGroup = page.getByTestId("sidebar-status-group-rows-done");
      const attentionGroup = page.getByTestId("sidebar-status-group-rows-attention");
      const doneRow = doneGroup.getByTestId(`sidebar-workspace-row-${key}`);
      await expect(doneRow).toBeVisible({ timeout: 30_000 });

      // Snooze for 2 seconds; once it expires, the daemon wakes it into Ready to review.
      await snoozeClient.setWorkspaceSnooze(
        workspace.id,
        new Date(Date.now() + 2_000).toISOString(),
      );
      await expect(doneRow).toBeHidden({ timeout: 10_000 });

      const wokenRow = attentionGroup.getByTestId(`sidebar-workspace-row-${key}`);
      await expect(wokenRow).toBeVisible({ timeout: 25_000 });
      await expect(wokenRow.getByTestId("sidebar-workspace-snooze-wake")).toContainText("Woke");

      // Opening the workspace clears attention and drops the wake cue.
      await wokenRow.click();
      await expect(doneRow).toBeVisible({ timeout: 15_000 });
      await expect(doneRow.getByTestId("sidebar-workspace-snooze-wake")).toBeHidden();
      await expect(attentionGroup.getByTestId(`sidebar-workspace-row-${key}`)).toBeHidden();
    } finally {
      await repoFixture.cleanup().catch(() => undefined);
      await snoozeClient.close().catch(() => undefined);
      await seedClient.close().catch(() => undefined);
    }
  });

  test("keeps a snoozed heartbeat workspace in Scheduled with a running ring and next run time while checking", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const workspace = await seedMockAgentWorkspace({
      repoPrefix: "quiet-heartbeat-",
      title: "Quiet heartbeat check",
      model: "ten-second-stream",
    });
    const client = await connectDaemonClient<
      Pick<
        InternalDaemonClient,
        | "close"
        | "connect"
        | "setWorkspaceSnooze"
        | "scheduleCreate"
        | "scheduleRunOnce"
        | "scheduleDelete"
      >
    >({ clientIdPrefix: "snooze-quiet-heartbeat" });

    let scheduleId: string | undefined;
    try {
      const created = await client.scheduleCreate({
        name: "Nightly check",
        prompt: "Check status quietly",
        cadence: { type: "cron", expression: "0 22 * * *", timezone: "America/Los_Angeles" },
        target: { type: "self", agentId: workspace.agentId },
        runOnCreate: false,
      });
      expect(created.error).toBeNull();
      scheduleId = created.schedule!.id;

      await client.setWorkspaceSnooze(workspace.workspaceId, null, { untilWake: true });

      const key = `${getServerId()}:${workspace.workspaceId}`;
      await page.setViewportSize({ width: 960, height: 640 });
      await gotoAppShell(page);

      const scheduledToggle = page.getByTestId("sidebar-status-group-scheduled");
      await expect(scheduledToggle).toBeVisible({ timeout: 15_000 });
      await scheduledToggle.click();

      const snoozedRow = page.getByTestId(`sidebar-snoozed-row-${key}`);
      await expect(snoozedRow).toBeVisible({ timeout: 10_000 });
      await expect(snoozedRow).toContainText("10pm");

      const runPromise = client.scheduleRunOnce({ id: scheduleId });

      await expect(page.getByTestId(`sidebar-snoozed-running-indicator-${key}`)).toBeVisible({
        timeout: 15_000,
      });
      await expect(
        page
          .getByTestId("sidebar-status-group-rows-running")
          .getByTestId(`sidebar-workspace-row-${key}`),
      ).toHaveCount(0);
      await expect(snoozedRow).toContainText("10pm");
      await expect(snoozedRow).not.toContainText("Checking");

      const runResult = await runPromise;
      expect(runResult.error).toBeNull();
    } finally {
      if (scheduleId) {
        await client.scheduleDelete({ id: scheduleId }).catch(() => undefined);
      }
      await client.close().catch(() => undefined);
      await workspace.cleanup().catch(() => undefined);
    }
  });

  test("snoozes a Ready to review workspace into Scheduled", async ({ page }) => {
    test.setTimeout(90_000);
    const workspace = await seedMockAgentWorkspace({
      repoPrefix: "snooze-ready-",
      title: "Ready to review snooze",
      initialPrompt: "Finish so the workspace is ready to review",
    });

    try {
      const finished = await workspace.client.waitForFinish(workspace.agentId, 30_000);
      expect(finished.status).toBe("idle");

      const key = `${getServerId()}:${workspace.workspaceId}`;
      await page.setViewportSize({ width: 960, height: 640 });
      await gotoAppShell(page);

      const attentionGroup = page.getByTestId("sidebar-status-group-rows-attention");
      const doneGroup = page.getByTestId("sidebar-status-group-rows-done");
      const row = attentionGroup.getByTestId(`sidebar-workspace-row-${key}`);
      await expect(row).toBeVisible({ timeout: 30_000 });

      await row.click({ button: "right" });
      const snoozeTrigger = page.getByTestId(`sidebar-workspace-menu-snooze-${key}`);
      await expect(snoozeTrigger).toBeVisible();
      await snoozeTrigger.hover();

      const inOneHourItem = page.getByTestId("workspace-snooze-preset-inOneHour");
      await expect(inOneHourItem).toBeVisible();
      await inOneHourItem.click();

      await expect(row).toBeHidden({ timeout: 15_000 });
      await expect(doneGroup.getByTestId(`sidebar-workspace-row-${key}`)).toHaveCount(0);

      const scheduledToggle = page.getByTestId("sidebar-status-group-scheduled");
      await expect(scheduledToggle).toBeVisible();
      await scheduledToggle.click();

      const snoozedRow = page.getByTestId(`sidebar-snoozed-row-${key}`);
      await expect(snoozedRow).toBeVisible({ timeout: 10_000 });
    } finally {
      await workspace.cleanup().catch(() => undefined);
    }
  });
});
