import type { Locator } from "@playwright/test";
import { test, expect } from "../support/fixtures";
import { gateSecondToolCall } from "../support/helpers/tool-call-gate";
import { expectComposerVisible } from "../support/helpers/composer";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";

interface PulseEvidence {
  durationMs: number;
  label: string;
  renderedWidth: number;
}

// This fork highlights a running tool call by pulsing the opacity of a copy of its label row,
// as a Web Animation. Upstream sweeps a gradient it has to measure the label for.
async function readRunningPulses(locator: Locator): Promise<PulseEvidence[]> {
  return locator.evaluate((root) => {
    const pulses: PulseEvidence[] = [];
    for (const element of root.querySelectorAll<HTMLElement>("*")) {
      for (const animation of element.getAnimations()) {
        const effect = animation.effect;
        if (animation.playState !== "running" || !(effect instanceof KeyframeEffect)) continue;
        if (!effect.getKeyframes().every((frame) => "opacity" in frame)) continue;
        pulses.push({
          durationMs: Number(effect.getTiming().duration),
          label: element.textContent ?? "",
          renderedWidth: element.getBoundingClientRect().width,
        });
      }
    }
    return pulses;
  });
}

async function readPulseEvidence(locator: Locator): Promise<PulseEvidence> {
  const [pulse] = await readRunningPulses(locator);
  if (!pulse) {
    throw new Error("Expected a running pulse inside the badge");
  }
  return pulse;
}

test("pulses an overview heading that becomes loading after its idle mount", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    localStorage.setItem(
      "@paseo:app-settings",
      JSON.stringify({ chatDisplay: "collapseToolCalls" }),
    );
  });
  const agent = await seedMockAgentWorkspace({
    repoPrefix: "tool-call-shimmer-",
    title: "Tool-call shimmer",
    model: "ten-second-stream",
  });

  try {
    const gate = await gateSecondToolCall(page, agent.agentId);
    await openAgentRoute(page, {
      workspaceId: agent.workspaceId,
      agentId: agent.agentId,
    });
    await expectComposerVisible(page);
    await agent.client.sendAgentMessage(agent.agentId, "Prove the overview shimmer lifecycle.");

    await gate.waitForFirstCompleted();
    const group = page.getByTestId("tool-call-group").first();
    await expect(group).toBeVisible();
    const idleGroupHandle = await group.elementHandle();
    if (!idleGroupHandle) {
      throw new Error("Expected the idle tool-call group to be mounted");
    }
    await expect.poll(() => readRunningPulses(group)).toEqual([]);

    await gate.waitForSecondRunning();
    gate.releaseSecondRunning();
    await expect.poll(() => readRunningPulses(group)).not.toEqual([]);
    const sameGroupNode = await group.evaluate(
      (node, previous) => node === previous,
      idleGroupHandle,
    );

    await group.click();
    const runningChild = page.getByTestId("tool-call-badge").last();
    await expect(runningChild).toBeVisible();
    const header = await readPulseEvidence(group);
    const child = await readPulseEvidence(runningChild);
    const evidence = { sameGroupNode, header, child };
    await testInfo.attach("tool-call-shimmer-evidence", {
      body: JSON.stringify(evidence, null, 2),
      contentType: "application/json",
    });

    expect(sameGroupNode).toBe(true);
    expect(child.durationMs).toBeGreaterThan(0);
    expect(child.renderedWidth).toBeGreaterThan(0);
    expect(header.durationMs).toBeGreaterThan(0);
    expect(header.label).not.toBe("");
    expect(
      header.renderedWidth,
      `The retained header's pulse over "${header.label}" has no width`,
    ).toBeGreaterThan(0);
  } finally {
    await agent.cleanup();
  }
});
