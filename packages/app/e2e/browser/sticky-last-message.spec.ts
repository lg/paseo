import { expect, type Page } from "@playwright/test";
import { test } from "../support/fixtures";
import { waitForScrollableChat } from "../support/helpers/agent-bottom-anchor";
import { attachImageFromMenu, submitMessage } from "../support/helpers/composer";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";

const CAPTURE_SCREENSHOTS = process.env.CAPTURE_STICKY_SCREENSHOTS === "1";
const SCREENSHOT_SUFFIX = process.env.STICKY_SCREENSHOT_SUFFIX ?? "";

const TEST_IMAGE = {
  name: "window-sky.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAFElEQVR42mP8z8AARMAgBoYGBgYAET0BA78+a/8AAAAASUVORK5CYII=",
    "base64",
  ),
};

function readSlotTransform(page: Page): Promise<string> {
  return page.getByTestId("sticky-last-message-slot").evaluate((node) => node.style.transform);
}

function readTestIdHeight(page: Page, testId: string): Promise<number> {
  return page
    .getByTestId(testId)
    .evaluate((node) => Math.round(node.getBoundingClientRect().height));
}

function readTestIdOpacity(page: Page, testId: string): Promise<string> {
  return page.getByTestId(testId).evaluate((node) => node.style.opacity);
}

function readInlineBubbleOpacity(page: Page, index: number): Promise<string> {
  return page
    .locator('[data-testid="agent-chat-scroll"]:visible')
    .first()
    .evaluate((container, targetIndex) => {
      const bubbles = container.querySelectorAll<HTMLElement>(
        '[data-testid="user-message-bubble"]',
      );
      const bubble = bubbles[targetIndex];
      return bubble ? window.getComputedStyle(bubble).opacity : "missing";
    }, index);
}

const FIRST_LONG_PROMPT = [
  "Can you refactor the chat scroll handler so the active prompt stays pinned at the top of the viewport?",
  "Cap the sticky preview to 2-3 lines and add a smooth bottom fade when the prompt is longer than that.",
  "Make sure the next user message pushes the stuck bubble up seamlessly as you scroll through turns,",
  "and keep it hidden whenever the whole conversation fits in the window.",
].join("\n");

const SECOND_SHORT_PROMPT = "Fix the flaky scroll visibility test in strategy-web.";

test.describe("Sticky prompt header", () => {
  test("floats the active turn's prompt, pushes it up on scroll, and jumps back on click", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 1280, height: 820 });

    const agent = await seedMockAgentWorkspace({
      repoPrefix: "sticky-prompt-multi-",
      title: "Sticky prompt header",
      model: "ten-second-stream",
      initialPrompt: FIRST_LONG_PROMPT,
    });

    try {
      await agent.client.waitForFinish(agent.agentId, 20_000);
      await agent.client.sendAgentMessage(agent.agentId, SECOND_SHORT_PROMPT);

      await openAgentRoute(page, agent);
      await waitForScrollableChat(page, { minScrollableDistance: 1200, timeout: 30_000 });
      await agent.client.waitForFinish(agent.agentId, 20_000);

      const sticky = page.getByTestId("sticky-last-message");
      await expect(sticky).toBeVisible({ timeout: 20_000 });
      await expect(sticky).toContainText(SECOND_SHORT_PROMPT);
      await expect(page.getByTestId("sticky-last-message-fade")).toHaveCount(0);

      if (CAPTURE_SCREENSHOTS) {
        await page.screenshot({ path: "/tmp/sticky-prompt-turn2.png" });
      }

      // Scroll up so the second prompt pushes the first long prompt partially upward.
      const scrollContainer = page.locator('[data-testid="agent-chat-scroll"]:visible').first();
      const secondBubbleTopInContent = await scrollContainer.evaluate((container) => {
        const bubbles = Array.from(
          container.querySelectorAll<HTMLElement>('[data-testid="user-message-bubble"]'),
        );
        const second = bubbles[1];
        if (!second) return null;
        return (
          second.getBoundingClientRect().top -
          container.getBoundingClientRect().top +
          container.scrollTop
        );
      });
      expect(secondBubbleTopInContent).not.toBeNull();

      // Position turn 2 right across its top docking boundary (top = 8, 4, 0, -6) and verify
      // the inline bubble hides atomically whenever the sticky copy takes over so no ghost top
      // edge or corner ever pokes out behind the sticky bubble.
      for (const offset of [4, 0, -6]) {
        await scrollContainer.evaluate(
          (container, { targetTop, desiredTop }) => {
            container.scrollTop = Math.max(0, targetTop - desiredTop);
          },
          { targetTop: secondBubbleTopInContent!, desiredTop: offset },
        );
        await expect(sticky).toContainText(SECOND_SHORT_PROMPT);
        await expect.poll(() => readInlineBubbleOpacity(page, 1)).toBe("0");
        const alignmentDiff = await scrollContainer.evaluate((container) => {
          const inlineBubble = container.querySelectorAll<HTMLElement>(
            '[data-testid="user-message-bubble"]',
          )[1];
          const stickyBubble = document.querySelector<HTMLElement>(
            '[data-testid="sticky-last-message"]',
          );
          if (!inlineBubble || !stickyBubble) return null;
          const inlineRect = inlineBubble.getBoundingClientRect();
          const stickyRect = stickyBubble.getBoundingClientRect();
          return {
            leftDiff: Math.abs(inlineRect.left - stickyRect.left),
            rightDiff: Math.abs(inlineRect.right - stickyRect.right),
            widthDiff: Math.abs(inlineRect.width - stickyRect.width),
          };
        });
        expect(alignmentDiff).not.toBeNull();
        expect(alignmentDiff!.leftDiff).toBeLessThanOrEqual(0.5);
        expect(alignmentDiff!.rightDiff).toBeLessThanOrEqual(0.5);
        expect(alignmentDiff!.widthDiff).toBeLessThanOrEqual(0.5);
      }

      if (CAPTURE_SCREENSHOTS) {
        // Capture dark-mode closeups right at top = 0px and top = -6px to verify zero seam/corner bleed.
        await page.emulateMedia({ colorScheme: "dark" });
        for (const offset of [0, -6]) {
          await scrollContainer.evaluate(
            (container, { targetTop, desiredTop }) => {
              container.scrollTop = Math.max(0, targetTop - desiredTop);
            },
            { targetTop: secondBubbleTopInContent!, desiredTop: offset },
          );
          await expect.poll(() => readInlineBubbleOpacity(page, 1)).toBe("0");
          const clipBox = await sticky.boundingBox();
          await page.screenshot({
            path: `/tmp/sticky-prompt-dark-top-${offset}.png`,
            clip: clipBox
              ? {
                  x: Math.max(0, clipBox.x - 40),
                  y: Math.max(0, clipBox.y - 36),
                  width: Math.min(500, clipBox.width + 80),
                  height: clipBox.height + 64,
                }
              : undefined,
          });
        }
        await page.emulateMedia({ colorScheme: "light" });
      }

      // Position the second bubble 55px from viewport top so it visibly pushes turn 1's 74px bubble up.
      await scrollContainer.evaluate((container, targetTop) => {
        container.scrollTop = Math.max(0, targetTop - 55);
      }, secondBubbleTopInContent!);

      await expect(sticky).toContainText("Can you refactor the chat scroll handler");
      await expect.poll(() => readInlineBubbleOpacity(page, 1)).toBe("1");
      await expect(page.getByTestId("sticky-last-message-fade")).toBeVisible();
      await expect.poll(() => readSlotTransform(page)).toMatch(/^translateY\(-/);

      if (CAPTURE_SCREENSHOTS) {
        await page.screenshot({ path: "/tmp/sticky-prompt-push-handoff.png" });
      }

      // Scroll slightly further up into turn 1 so turn 1's long prompt rests unpushed at top.
      await scrollContainer.evaluate((container, targetTop) => {
        container.scrollTop = Math.max(0, targetTop - 260);
      }, secondBubbleTopInContent!);

      await expect(sticky).toContainText("Can you refactor the chat scroll handler");
      await expect.poll(() => readSlotTransform(page)).toBe("");

      if (CAPTURE_SCREENSHOTS) {
        await page.screenshot({ path: "/tmp/sticky-prompt-turn1-long.png" });
      }

      // Scroll to turn 1's exact rest position (top = 4px) and verify it unfolds flush with
      // the inline bubble (no double-bubble overlap, zero fade, zero shadow, zero scrim).
      const firstBubbleGeometry = await scrollContainer.evaluate((container) => {
        const first = container.querySelector<HTMLElement>('[data-testid="user-message-bubble"]');
        if (!first) return null;
        const rect = first.getBoundingClientRect();
        return {
          topInContent: rect.top - container.getBoundingClientRect().top + container.scrollTop,
          height: rect.height,
        };
      });
      expect(firstBubbleGeometry).not.toBeNull();
      await scrollContainer.evaluate((container, targetTop) => {
        container.scrollTop = Math.max(0, targetTop - 4);
      }, firstBubbleGeometry!.topInContent);

      await expect(sticky).toBeVisible();
      await expect
        .poll(() => readTestIdHeight(page, "sticky-last-message"))
        .toBeCloseTo(Math.round(firstBubbleGeometry!.height), -1);
      await expect.poll(() => readTestIdOpacity(page, "sticky-last-message-fade")).toBe("0");
      await expect.poll(() => readTestIdOpacity(page, "sticky-last-message-scrim")).toBe("0");

      if (CAPTURE_SCREENSHOTS) {
        await page.screenshot({ path: "/tmp/sticky-prompt-unfolded-handoff.png" });
      }

      // Clicking the sticky bubble jumps back to turn 1's prompt and unsticks cleanly.
      await sticky.click();
      await expect(sticky).toBeHidden({ timeout: 10_000 });
    } finally {
      await agent.cleanup();
    }
  });

  test("stays hidden when a short quick chat fits inside the window", async ({ page }) => {
    test.setTimeout(60_000);
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 1280, height: 820 });

    const quickPrompt = "What port does the dev daemon listen on?";
    const quickReply =
      "The dev daemon binds a checkout-local port in `.dev/paseo-home` instead of `6767`.";

    const agent = await seedMockAgentWorkspace({
      repoPrefix: "sticky-prompt-quick-",
      title: "Quick chat",
      model: "e2e-fast-stream",
      initialPrompt: quickPrompt,
      featureValues: { mockAssistantResponse: quickReply },
    });

    try {
      await agent.client.waitForFinish(agent.agentId, 20_000);
      await openAgentRoute(page, agent);

      await expect(
        page.getByTestId("user-message-bubble").filter({ hasText: quickPrompt }),
      ).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText("checkout-local port")).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText("Updating messages")).toBeHidden({ timeout: 10_000 });

      const scrollContainer = page.locator('[data-testid="agent-chat-scroll"]:visible').first();
      const scrollMetrics = await scrollContainer.evaluate((container) => ({
        scrollHeight: container.scrollHeight,
        clientHeight: container.clientHeight,
      }));
      expect(scrollMetrics.scrollHeight).toBeLessThanOrEqual(scrollMetrics.clientHeight + 1);
      await expect(page.getByTestId("sticky-last-message")).toHaveCount(0);

      if (CAPTURE_SCREENSHOTS) {
        await page.screenshot({ path: "/tmp/sticky-prompt-quickchat.png" });
      }
    } finally {
      await agent.cleanup();
    }
  });

  test("waits for an image attachment to scroll past before docking the text-only sticky bubble", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 900, height: 760 });

    const imagePrompt = "it'll be a good day for this today!";
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "sticky-prompt-image-",
      title: "Sticky image prompt",
      model: "ten-second-stream",
    });

    try {
      await openAgentRoute(page, agent);
      await attachImageFromMenu(page, TEST_IMAGE);
      await submitMessage(page, imagePrompt);
      await waitForScrollableChat(page, { minScrollableDistance: 400, timeout: 30_000 });
      await agent.client.waitForFinish(agent.agentId, 20_000);

      const scrollContainer = page.locator('[data-testid="agent-chat-scroll"]:visible').first();
      const sticky = page.getByTestId("sticky-last-message");

      const geometry = await scrollContainer.evaluate((container) => {
        const bubble = container.querySelector<HTMLElement>('[data-testid="user-message-bubble"]');
        const text = bubble?.querySelector<HTMLElement>('[data-message-text="true"]');
        if (!bubble || !text) return null;
        const containerRect = container.getBoundingClientRect();
        const bubbleRect = bubble.getBoundingClientRect();
        const textRect = text.getBoundingClientRect();
        const paddingTop = Number.parseFloat(window.getComputedStyle(bubble).paddingTop) || 0;
        return {
          bubbleTopInContent: bubbleRect.top - containerRect.top + container.scrollTop,
          dockTopInContent: textRect.top - paddingTop - containerRect.top + container.scrollTop,
          bubbleHeight: bubbleRect.height,
        };
      });
      expect(geometry).not.toBeNull();
      expect(geometry!.dockTopInContent).toBeGreaterThan(geometry!.bubbleTopInContent + 30);

      // Scroll so the image is halfway past the top of the viewport, while the prompt text is still
      // visible below it inside the inline bubble.
      const midImageScrollTop = Math.round(
        (geometry!.bubbleTopInContent + geometry!.dockTopInContent) / 2 - 4,
      );
      await scrollContainer.evaluate((container, targetScrollTop) => {
        container.scrollTop = Math.max(0, targetScrollTop);
      }, midImageScrollTop);
      await page.waitForTimeout(150);

      if (CAPTURE_SCREENSHOTS) {
        const suffix = SCREENSHOT_SUFFIX ? `-${SCREENSHOT_SUFFIX}` : "";
        await page.screenshot({ path: `/tmp/sticky-prompt-image${suffix}.png` });
      }

      // While the image is still scrolling out and the text has not reached restTop, the sticky
      // bubble must stay unmounted and the inline bubble must stay visible.
      await expect(sticky).toHaveCount(0);
      await expect.poll(() => readInlineBubbleOpacity(page, 0)).toBe("1");

      // Once scrolled past the image so the text reaches restTop (4px), the sticky bubble docks
      // and atomically hides the inline bubble.
      await scrollContainer.evaluate(
        (container, targetScrollTop) => {
          container.scrollTop = Math.max(0, targetScrollTop);
        },
        Math.ceil(geometry!.dockTopInContent - 4),
      );
      await expect(sticky).toBeVisible();
      await expect(sticky).toContainText(imagePrompt);
      await expect.poll(() => readInlineBubbleOpacity(page, 0)).toBe("0");
    } finally {
      await agent.cleanup();
    }
  });
});
