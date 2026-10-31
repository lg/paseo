import type { Locator } from "@playwright/test";
import { expect, test as base } from "../support/fixtures";
import {
  composerLocator,
  expectComposerVisible,
  submitMessageWithButton,
} from "../support/helpers/composer";
import {
  closeContextWindowSheet,
  contextWindowDetails,
  hoverContextWindowMeter,
  leaveContextWindowMeter,
  type MockAgentSession,
  moveOntoContextWindowDetails,
  openAgent,
  pressContextWindowMeter,
  qaScreenshot,
  seedAgentWithContextWindow,
} from "../support/helpers/context-window";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";

const test = base.extend<{ agent: MockAgentSession }>({
  agent: async ({ page: _page }, provide) => {
    const agent = await seedAgentWithContextWindow();
    try {
      await provide(agent);
    } finally {
      await agent.cleanup();
    }
  },
});

// The outer meter owns the accessible label; its SVG is decorative.
async function expectDecorativeContextRing(meter: Locator): Promise<void> {
  const ring = meter.locator("svg");
  await expect(ring).toHaveAttribute("aria-hidden", "true");
  await expect(ring).not.toHaveAttribute("accessibilityElementsHidden");
  await expect(ring).not.toHaveAttribute("importantForAccessibility");
}

// Where the progress arc is painted, as its centroid relative to the ring's centre in pixels.
// Reads the rendered pixels, so any rotation that does not reach the screen counts as none.
async function progressArcCentroid(meter: Locator): Promise<{ x: number; y: number }> {
  const ring = meter.locator("svg");
  const progressColor = await ring
    .locator("circle")
    .last()
    .evaluate((circle) => getComputedStyle(circle).stroke);
  const screenshot = await ring.screenshot();
  return ring.evaluate(
    async (_svg, { png, color }) => {
      const image = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${png}`)).blob(),
      );
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      const [r, g, b] = color.match(/\d+/g)!.map(Number);
      let sumX = 0;
      let sumY = 0;
      let count = 0;
      for (let y = 0; y < image.height; y += 1) {
        for (let x = 0; x < image.width; x += 1) {
          const i = (y * image.width + x) * 4;
          const distance =
            Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b);
          if (distance < 40) {
            sumX += x;
            sumY += y;
            count += 1;
          }
        }
      }
      if (count === 0) {
        throw new Error(`No pixels painted in the progress colour ${color}`);
      }
      return { x: sumX / count - image.width / 2, y: sumY / count - image.height / 2 };
    },
    { png: screenshot.toString("base64"), color: progressColor },
  );
}

test.describe("context window meter", () => {
  test("draws the filled context clockwise from twelve o'clock", async ({ page }) => {
    test.setTimeout(180_000);
    // 32,000 of the mock's 128,000-token window: a quarter, from twelve to three o'clock.
    const session = await seedMockAgentWorkspace({
      repoPrefix: "context-window-meter-",
      title: "Context window meter e2e",
      initialPrompt: "emit 32000 byte file agent stream payload",
    });
    try {
      await openAgentRoute(page, session);
      await expectComposerVisible(page);
      const meter = page.getByTestId("context-window-meter");
      await expect(meter).toHaveAccessibleName(/25%/, { timeout: 30_000 });

      await expectDecorativeContextRing(meter);
      const centroid = await progressArcCentroid(meter);
      expect(centroid.x).toBeGreaterThan(1);
      expect(centroid.y).toBeLessThan(-1);
    } finally {
      await session.cleanup();
    }
  });
});

const DESKTOP = { width: 1440, height: 900 };
const COMPACT = { width: 390, height: 844 };

for (const layout of [
  {
    name: "desktop",
    viewport: DESKTOP,
    open: hoverContextWindowMeter,
    close: leaveContextWindowMeter,
  },
  {
    name: "compact",
    viewport: COMPACT,
    open: pressContextWindowMeter,
    close: closeContextWindowSheet,
  },
]) {
  test(`shows context details before the first turn (${layout.name})`, async ({ page }) => {
    test.setTimeout(180_000);
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "context-window-empty-",
      title: "Agent before its first turn",
    });
    try {
      await page.setViewportSize(layout.viewport);
      await openAgent(page, agent);

      await test.step("the empty meter opens context details", async () => {
        const details = await layout.open(page, "Context window: No context data");
        await expect(details.getByText("No context data", { exact: true })).toBeVisible();
        await expect(details.getByText("0% used", { exact: true })).toHaveCount(0);
        await expect(details.getByText(/tokens$/)).toHaveCount(0);
        await qaScreenshot(page, `context-without-data-${layout.name}`);
        await layout.close(page);
      });

      await test.step("the first context reading replaces the empty state", async () => {
        await submitMessageWithButton(page, "emit 32000 byte file agent stream payload");
        const details = await layout.open(page);
        await expect(details.getByText("25% used", { exact: true })).toBeVisible();
        await expect(details.getByText("32k / 128k tokens", { exact: true })).toBeVisible();
        await expect(details.getByText("No context data", { exact: true })).toHaveCount(0);
      });
    } finally {
      await agent.cleanup();
    }
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`the context window hover card shows the context details (${theme})`, async ({
    page,
    agent,
  }) => {
    test.setTimeout(240_000);
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize(DESKTOP);
    await openAgent(page, agent);

    await test.step("hovering the meter shows how full the window is", async () => {
      const card = await hoverContextWindowMeter(page);
      await expect(card.getByText("25% used", { exact: true })).toBeVisible();
      await expect(card.getByText("32k / 128k tokens", { exact: true })).toBeVisible();
      await qaScreenshot(page, `hover-card-desktop-${theme}`);
    });

    await test.step("the card stays open while the pointer moves onto it", async () => {
      const card = contextWindowDetails(page);
      await moveOntoContextWindowDetails(page, card);
      await page.waitForTimeout(300);
      await expect(card).toBeVisible();
    });

    await test.step("leaving the card closes it", async () => {
      await leaveContextWindowMeter(page);
    });
  });

  test(`the context window sheet shows the context details (${theme})`, async ({ page, agent }) => {
    test.setTimeout(240_000);
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize(COMPACT);
    await openAgent(page, agent);

    await test.step("pressing the meter shows how full the window is", async () => {
      const sheet = await pressContextWindowMeter(page);
      await expect(sheet.getByText("25% used", { exact: true })).toBeVisible();
      await expect(sheet.getByText("32k / 128k tokens", { exact: true })).toBeVisible();
      await qaScreenshot(page, `sheet-compact-${theme}`);
    });

    await test.step("Close dismisses the sheet", async () => {
      await closeContextWindowSheet(page);
    });
  });
}

test("context details support keyboard entry and dismiss when the viewport moves", async ({
  page,
  agent,
}) => {
  await page.setViewportSize(DESKTOP);
  await openAgent(page, agent);
  await submitMessageWithButton(page, "withhold synthetic user message until interrupted");
  const stop = page.getByRole("button", { name: /stop|cancel/i }).first();
  await expect(stop).toBeVisible();
  const meter = page.getByTestId("context-window-meter");
  const trigger = page.getByRole("button", {
    name: (await meter.getAttribute("aria-label"))!,
    exact: true,
  });
  await expect(trigger).toHaveAttribute("tabindex", "0");
  await trigger.focus();
  const details = contextWindowDetails(page);
  await expect(details).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await expect(stop).toBeVisible();
  await expect(trigger).toBeFocused();
  for (const key of ["Enter", " "]) {
    await trigger.press(key);
    await expect(details).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(details).toHaveCount(0);
    await expect(stop).toBeVisible();
    await expect(trigger).toBeFocused();
  }
  await trigger.press("ArrowDown");
  await expect(details).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 850 });
  await expect(details).toHaveCount(0);
});

test("context details stay open while the chat streams", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(DESKTOP);
  const session = await seedMockAgentWorkspace({
    repoPrefix: "context-window-streaming-",
    title: "Context details while streaming",
    model: "ten-second-stream",
  });
  try {
    await openAgentRoute(page, session);
    await expectComposerVisible(page);
    await submitMessageWithButton(page, "Stream while the context details are open.");
    const stop = page.getByRole("button", { name: /stop|cancel/i }).first();
    await expect(stop).toBeVisible();
    const details = await pressContextWindowMeter(page, /^Context window/);
    await expect(stop).toBeVisible();
    await qaScreenshot(page, "context-details-while-streaming");

    await expect(stop).toHaveCount(0, { timeout: 30_000 });
    await expect(details).toBeVisible();
    await qaScreenshot(page, "context-details-after-streaming");
  } finally {
    await session.cleanup();
  }
});

test("pointer hovering context details preserves composer focus", async ({ page, agent }) => {
  await page.setViewportSize(DESKTOP);
  await openAgent(page, agent);
  const input = composerLocator(page);
  await input.focus();
  await hoverContextWindowMeter(page);
  await expect(input).toBeFocused();
  await leaveContextWindowMeter(page);
  await expect(input).toBeFocused();
});

test("Find remains available after dismissing context details", async ({ page, agent }) => {
  await page.setViewportSize(DESKTOP);
  await openAgent(page, agent);
  const meter = page.getByTestId("context-window-meter");
  const trigger = page.getByRole("button", {
    name: (await meter.getAttribute("aria-label"))!,
    exact: true,
  });
  await trigger.focus();
  await expect(contextWindowDetails(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(contextWindowDetails(page)).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.getByRole("textbox", { name: "Find in pane", exact: true })).toBeFocused();
});
