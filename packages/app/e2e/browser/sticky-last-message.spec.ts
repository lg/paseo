import { expect } from "@playwright/test";
import { test } from "../support/fixtures";
import { waitForScrollableChat } from "../support/helpers/agent-bottom-anchor";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";

const CAPTURE_SCREENSHOTS = process.env.CAPTURE_STICKY_SCREENSHOTS === "1";

const LONG_PROMPT = [
  "Can you refactor the chat scroll handler so my last sent message stays pinned at the top of the viewport?",
  "Cap the sticky preview to 2-3 lines and add a smooth bottom fade when the prompt is longer than that.",
  "Also make sure clicking the sticky preview jumps right back up to the full message in the transcript,",
  "and keep it hidden whenever the original bubble is still visible or when viewing an older detached window.",
].join("\n");

const SHORT_PROMPT = "Fix the flaky scroll visibility test in strategy-web.";

test.describe("Sticky last user message", () => {
  test("pins a long last message with a 3-line fade and jumps back on click", async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 1280, height: 820 });

    const agent = await seedMockAgentWorkspace({
      repoPrefix: "sticky-last-message-long-",
      title: "Sticky last message",
      model: "ten-second-stream",
      initialPrompt: LONG_PROMPT,
    });

    try {
      await openAgentRoute(page, agent);
      await waitForScrollableChat(page, { minScrollableDistance: 600, timeout: 30_000 });

      const sticky = page.getByTestId("sticky-last-message");
      await expect(sticky).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId("sticky-last-message-fade")).toBeVisible();

      if (CAPTURE_SCREENSHOTS) {
        await page.screenshot({ path: "/tmp/sticky-last-message-desktop-long.png" });
      }

      // Also check compact mobile viewport while scrolled past the long prompt.
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(sticky).toBeVisible();
      if (CAPTURE_SCREENSHOTS) {
        await page.screenshot({ path: "/tmp/sticky-last-message-mobile-long.png" });
      }

      // Clicking the sticky bubble jumps back to the original message and hides the sticky bar.
      await page.setViewportSize({ width: 1280, height: 820 });
      await sticky.click();
      await expect(sticky).toBeHidden({ timeout: 10_000 });
    } finally {
      await agent.cleanup();
    }
  });

  test("pins a short last message without a bottom fade", async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 1280, height: 820 });

    const agent = await seedMockAgentWorkspace({
      repoPrefix: "sticky-last-message-short-",
      title: "Sticky short message",
      model: "ten-second-stream",
      initialPrompt: SHORT_PROMPT,
    });

    try {
      await openAgentRoute(page, agent);
      await waitForScrollableChat(page, { minScrollableDistance: 600, timeout: 30_000 });

      const sticky = page.getByTestId("sticky-last-message");
      await expect(sticky).toBeVisible({ timeout: 20_000 });
      await expect(sticky).toContainText(SHORT_PROMPT);
      await expect(page.getByTestId("sticky-last-message-fade")).toHaveCount(0);

      if (CAPTURE_SCREENSHOTS) {
        await page.screenshot({ path: "/tmp/sticky-last-message-desktop-short.png" });
      }
    } finally {
      await agent.cleanup();
    }
  });
});
