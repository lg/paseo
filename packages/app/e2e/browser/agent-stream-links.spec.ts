import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { expectComposerVisible } from "../support/helpers/composer";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";

test.use({
  e2eDaemonConfig: {
    version: 1,
    agents: {
      providers: Object.fromEntries(
        [
          "claude",
          "codex",
          "copilot",
          "opencode",
          "pi",
          "omp",
          "antigravity",
          "hoplite",
          "muse",
        ].map((id) => [id, { enabled: false }]),
      ),
    },
  },
});

const STREAMED_LINKS_MARKDOWN = [
  "I audited the streaming pipeline across [text-reveal.ts](https://github.com/getpaseo/paseo/blob/main/packages/app/src/agent-stream/text-reveal.ts#L1-L282), [use-revealed-text.ts](https://github.com/getpaseo/paseo/blob/main/packages/app/src/hooks/use-revealed-text.ts#L1-L90), and [renderer.tsx](https://github.com/getpaseo/paseo/blob/main/packages/app/src/components/markdown/renderer.tsx#L70-L222) to trace how links appear while streaming.",
  "",
  "Relevant references:",
  "- [Markdown rendering guide](https://github.com/getpaseo/paseo/blob/main/docs/markdown-renderer.md#links-and-images) covers link resolution and platform rendering",
  "- [Stream performance notes](https://github.com/getpaseo/paseo/blob/main/docs/agent-stream-performance.md#the-pipeline) covers pacing and 60Hz frame cadence",
  "- [`source.ts`](https://github.com/getpaseo/paseo/blob/main/packages/app/src/components/markdown/source.ts#L154-L369) adapts links and images before parsing",
  "- [Wikipedia: Markdown (markup)](https://en.wikipedia.org/wiki/Markdown_(markup_language)) documents nested parentheses in URLs",
  "",
  "All links finished streaming cleanly.",
].join("\n");

interface LinkStreamFrameSample {
  text: string;
  height: number;
  linkCount: number;
  hasRawLinkSyntax: boolean;
}

interface LinkStreamReport {
  finished: boolean;
  samples: LinkStreamFrameSample[];
  maxShrinkPx: number;
  rawLinkFrames: string[];
  transientHeadingFrames: number;
  sawHighlightedPartialLabel: boolean;
  sawHighlightedFullPendingLabel: boolean;
  pendingLinkColor: string | null;
  resolvedLinkColor: string | null;
  unhighlightedGuideFrames: number;
}

async function sampleStreamingLinkFrames(page: Page): Promise<LinkStreamReport> {
  return await page.evaluate(async () => {
    const samples: LinkStreamFrameSample[] = [];
    const rawLinkFrames: string[] = [];
    let finished = false;
    let peakHeight = 0;
    let maxShrinkPx = 0;
    let transientHeadingFrames = 0;
    let sawHighlightedPartialLabel = false;
    let sawHighlightedFullPendingLabel = false;
    let pendingLinkColor: string | null = null;
    let resolvedLinkColor: string | null = null;
    let unhighlightedGuideFrames = 0;

    await new Promise<void>((resolve) => {
      const tick = () => {
        const message = document.querySelector<HTMLElement>('[data-testid="assistant-message"]');
        if (message) {
          const text = message.textContent ?? "";
          const height = Math.round(message.getBoundingClientRect().height);
          const anchors = Array.from(message.querySelectorAll<HTMLElement>("a"));
          const pendingLinks = Array.from(
            message.querySelectorAll<HTMLElement>('[data-paseo-pending-link="true"]'),
          );
          const linkCount = anchors.length;
          const guideAnchor = anchors.find((a) => a.textContent === "Markdown rendering guide");
          if (guideAnchor && !resolvedLinkColor) {
            resolvedLinkColor = getComputedStyle(guideAnchor).color;
          }
          const guidePending = pendingLinks.find((el) =>
            "Markdown rendering guide".startsWith(el.textContent ?? ""),
          );
          if (guidePending) {
            const pendingText = guidePending.textContent ?? "";
            if (!pendingLinkColor) {
              pendingLinkColor = getComputedStyle(guidePending).color;
            }
            if (pendingText.length > 0 && pendingText.length < "Markdown rendering guide".length) {
              sawHighlightedPartialLabel = true;
            }
            if (pendingText === "Markdown rendering guide") {
              sawHighlightedFullPendingLabel = true;
            }
          } else if (!guideAnchor && text.includes("Markdown")) {
            unhighlightedGuideFrames += 1;
          }
          const hasRawLinkSyntax =
            text.includes("[") || text.includes("](") || text.includes("https://");
          if (message.querySelectorAll("h1, h2, h3").length > 0) {
            transientHeadingFrames += 1;
          }
          if (height > peakHeight) {
            peakHeight = height;
          } else if (peakHeight - height > maxShrinkPx) {
            maxShrinkPx = peakHeight - height;
          }
          if (hasRawLinkSyntax) {
            rawLinkFrames.push(text);
          }
          samples.push({ text, height, linkCount, hasRawLinkSyntax });
          finished = text.includes("All links finished streaming cleanly.");
          if (finished) {
            resolve();
            return;
          }
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    return {
      finished,
      samples,
      maxShrinkPx,
      rawLinkFrames,
      transientHeadingFrames,
      sawHighlightedPartialLabel,
      sawHighlightedFullPendingLabel,
      pendingLinkColor,
      resolvedLinkColor,
      unhighlightedGuideFrames,
    };
  });
}

test("highlights streamed markdown link labels from the first character and links them in place", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const agent = await seedMockAgentWorkspace({
    repoPrefix: "streaming-links-",
    title: "Streaming links",
    model: "e2e-fast-stream",
    featureValues: {
      mockStreamingAssistantResponse: STREAMED_LINKS_MARKDOWN,
      mockStreamingAssistantIntervalMs: 25,
    },
  });

  try {
    await openAgentRoute(page, agent);
    await expectComposerVisible(page);

    const reportPromise = sampleStreamingLinkFrames(page);
    await agent.client.sendAgentMessage(agent.agentId, "Summarize the streaming link references.");
    const report = await reportPromise;

    await testInfo.attach("streaming-links-report", {
      body: JSON.stringify(
        {
          finished: report.finished,
          sampleCount: report.samples.length,
          maxShrinkPx: report.maxShrinkPx,
          rawLinkFrameCount: report.rawLinkFrames.length,
          firstRawLinkFrame: report.rawLinkFrames[0] ?? null,
          transientHeadingFrames: report.transientHeadingFrames,
          sawHighlightedPartialLabel: report.sawHighlightedPartialLabel,
          sawHighlightedFullPendingLabel: report.sawHighlightedFullPendingLabel,
          pendingLinkColor: report.pendingLinkColor,
          resolvedLinkColor: report.resolvedLinkColor,
          unhighlightedGuideFrames: report.unhighlightedGuideFrames,
        },
        null,
        2,
      ),
      contentType: "application/json",
    });

    expect(report.finished).toBe(true);
    expect(
      report.rawLinkFrames,
      "no streamed frame should paint raw incomplete link brackets or destinations",
    ).toEqual([]);
    expect(
      report.maxShrinkPx,
      "message height should not jump down and snap back as links finish",
    ).toBeLessThanOrEqual(2);
    expect(
      report.transientHeadingFrames,
      "withholding a bullet link right under a paragraph must not flash a setext heading",
    ).toBe(0);
    expect(
      report.sawHighlightedPartialLabel,
      "the link label should stream progressively in highlighted link styling",
    ).toBe(true);
    expect(
      report.sawHighlightedFullPendingLabel,
      "the full label should stay highlighted in place while its url streams",
    ).toBe(true);
    expect(
      report.unhighlightedGuideFrames,
      "the link label must never appear in default unhighlighted text color before linking",
    ).toBe(0);
    expect(report.pendingLinkColor).toBeTruthy();
    expect(report.pendingLinkColor).toBe(report.resolvedLinkColor);

    const links = await page.locator('[data-testid="assistant-message"] a').evaluateAll((anchors) =>
      anchors.map((anchor) => ({
        text: anchor.textContent ?? "",
        href: anchor.getAttribute("href") ?? "",
      })),
    );
    expect(links).toEqual([
      {
        text: "text-reveal.ts",
        href: "https://github.com/getpaseo/paseo/blob/main/packages/app/src/agent-stream/text-reveal.ts#L1-L282",
      },
      {
        text: "use-revealed-text.ts",
        href: "https://github.com/getpaseo/paseo/blob/main/packages/app/src/hooks/use-revealed-text.ts#L1-L90",
      },
      {
        text: "renderer.tsx",
        href: "https://github.com/getpaseo/paseo/blob/main/packages/app/src/components/markdown/renderer.tsx#L70-L222",
      },
      {
        text: "Markdown rendering guide",
        href: "https://github.com/getpaseo/paseo/blob/main/docs/markdown-renderer.md#links-and-images",
      },
      {
        text: "Stream performance notes",
        href: "https://github.com/getpaseo/paseo/blob/main/docs/agent-stream-performance.md#the-pipeline",
      },
      {
        text: "source.ts",
        href: "https://github.com/getpaseo/paseo/blob/main/packages/app/src/components/markdown/source.ts#L154-L369",
      },
      {
        text: "Wikipedia: Markdown (markup)",
        href: "https://en.wikipedia.org/wiki/Markdown_(markup_language)",
      },
    ]);
  } finally {
    await agent.cleanup();
  }
});
