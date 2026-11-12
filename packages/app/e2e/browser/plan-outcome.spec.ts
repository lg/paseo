import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { submitMessage } from "../support/helpers/composer";
import {
  archiveAgentAndOpenCold,
  openAgentRoute,
  seedMockAgentWorkspace,
  type MockAgentWorkspace,
} from "../support/helpers/mock-agent";
import {
  allowPermission,
  denyPermission,
  waitForPermissionPrompt,
} from "../support/helpers/permissions";
import { assertComposerIdle } from "../support/helpers/rewind-flow";

// The mock records this plan in the transcript as a tool call, the way Claude and Codex do.
const PLAN_PROMPT = "Emit a synthetic recorded plan approval.";
const PLAN_TEXT = "README note";
const STEER_PROMPT = "Do not implement anything. Emit synthetic reply STEER_RECEIVED";
const STEER_REPLY = "STEER_RECEIVED";

function planWithOutcome(page: Page, label: string) {
  return page
    .getByTestId("timeline-plan-card")
    .filter({ has: page.getByRole("button", { name: label, exact: true }) });
}

async function expectPlanOutcome(page: Page, label: string, expanded: boolean): Promise<void> {
  const card = planWithOutcome(page, label);
  await expect(card).toHaveCount(1, { timeout: 30_000 });
  await expect(card.getByRole("button", { name: label, exact: true })).toHaveAttribute(
    "aria-expanded",
    String(expanded),
  );
}

async function toggleRecordedPlan(page: Page, label: string, expanded: boolean): Promise<void> {
  await planWithOutcome(page, label).getByRole("button", { name: label, exact: true }).click();
  await expectPlanOutcome(page, label, expanded);
}

async function togglePendingPlan(page: Page, expanded: boolean): Promise<void> {
  const toggle = page
    .getByTestId("permission-plan-card")
    .getByRole("button", { name: "Plan", exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", String(expanded));
}

async function requestPlan(page: Page): Promise<void> {
  await submitMessage(page, PLAN_PROMPT);
  await waitForPermissionPrompt(page);
  await expect(page.getByTestId("permission-plan-card")).toContainText(PLAN_TEXT);
  // The pending card stands in for the transcript's copy of the plan.
  await expect(planWithOutcome(page, "Plan")).toHaveCount(0);
}

async function expectReply(page: Page, text: string): Promise<void> {
  await expect(page.getByTestId("assistant-message").filter({ hasText: text })).toBeVisible({
    timeout: 30_000,
  });
  await assertComposerIdle({ page });
}

/** Top-to-bottom order of the rejected plan, the follow-up that rejected it, and its answer. */
async function readConversationOrder(page: Page): Promise<string[]> {
  const boxes = await Promise.all([
    page.getByTestId("timeline-plan-card").boundingBox(),
    page.getByTestId("user-message").filter({ hasText: STEER_PROMPT }).boundingBox(),
    page.getByTestId("assistant-message").filter({ hasText: STEER_REPLY }).boundingBox(),
  ]);
  return boxes
    .map((box, index) => {
      if (!box) throw new Error("Expected the plan, follow-up, and answer to be rendered");
      return { role: ["plan", "question", "answer"][index]!, y: box.y };
    })
    .sort((a, b) => a.y - b.y)
    .map((item) => item.role);
}

async function expectSteeredConversation(page: Page): Promise<void> {
  await expect(page.getByTestId("timeline-plan-card")).toHaveCount(1, { timeout: 30_000 });
  await expectReply(page, STEER_REPLY);
  await expectPlanOutcome(page, "Rejected plan", false);
  expect(await readConversationOrder(page)).toEqual(["plan", "question", "answer"]);
}

async function rejectPlanWithFollowUp(page: Page): Promise<void> {
  await requestPlan(page);
  await togglePendingPlan(page, false);
  await expect(page.getByTestId("permission-request-deny")).toBeVisible();
  await togglePendingPlan(page, true);

  await submitMessage(page, STEER_PROMPT);
  await expect(page.getByTestId("permission-plan-card")).toHaveCount(0, { timeout: 30_000 });
  await expectSteeredConversation(page);
}

async function withPlanAgent(
  input: { repoPrefix: string; model?: string },
  journey: (agent: MockAgentWorkspace) => Promise<void>,
): Promise<void> {
  const agent = await seedMockAgentWorkspace({
    repoPrefix: input.repoPrefix,
    title: "Plan outcome",
    model: input.model,
  });
  try {
    await journey(agent);
  } finally {
    await agent.cleanup();
  }
}

test.describe("Plan outcome", () => {
  test.describe.configure({ timeout: 120_000 });

  test("a follow-up sent while a plan is pending rejects it and keeps the plan above it", async ({
    page,
  }) => {
    await withPlanAgent({ repoPrefix: "plan-outcome-steer-" }, async (agent) => {
      await openAgentRoute(page, agent);
      await rejectPlanWithFollowUp(page);

      await toggleRecordedPlan(page, "Rejected plan", true);
      await expect(planWithOutcome(page, "Rejected plan")).toContainText(PLAN_TEXT);
      await toggleRecordedPlan(page, "Rejected plan", false);

      await page.reload();
      await expectSteeredConversation(page);
    });
  });

  test("a rejected plan stays collapsed and an approved plan stays open, across a reload", async ({
    page,
  }) => {
    await withPlanAgent({ repoPrefix: "plan-outcome-buttons-" }, async (agent) => {
      await openAgentRoute(page, agent);

      await requestPlan(page);
      await denyPermission(page);
      await expectReply(page, "Synthetic plan rejected");
      await expectPlanOutcome(page, "Rejected plan", false);
      await toggleRecordedPlan(page, "Rejected plan", true);
      await expect(planWithOutcome(page, "Rejected plan")).toContainText(PLAN_TEXT);
      await toggleRecordedPlan(page, "Rejected plan", false);

      await requestPlan(page);
      await allowPermission(page);
      await expectReply(page, "Synthetic plan approved");
      const expectRecordedPlans = async () => {
        await expect(page.getByTestId("timeline-plan-card")).toHaveCount(2, { timeout: 30_000 });
        await expectPlanOutcome(page, "Rejected plan", false);
        await expectPlanOutcome(page, "Approved plan", true);
      };
      await expectRecordedPlans();
      await toggleRecordedPlan(page, "Approved plan", false);
      await toggleRecordedPlan(page, "Approved plan", true);

      await page.reload();
      await expectRecordedPlans();
      await toggleRecordedPlan(page, "Rejected plan", true);
      await expect(planWithOutcome(page, "Rejected plan")).toContainText(PLAN_TEXT);
    });
  });

  test("a rejected plan keeps its place when the transcript is rebuilt from provider history", async ({
    page,
  }) => {
    // Archiving drops the daemon's transcript, so the cold open below replays the provider's.
    await withPlanAgent(
      { repoPrefix: "plan-outcome-replay-", model: "e2e-resumable-stream" },
      async (agent) => {
        await openAgentRoute(page, agent);
        await rejectPlanWithFollowUp(page);

        await archiveAgentAndOpenCold(page, agent);

        await expect(page.getByTestId("timeline-plan-card")).toHaveCount(1, { timeout: 30_000 });
        await expectPlanOutcome(page, "Rejected plan", false);
        expect(await readConversationOrder(page)).toEqual(["plan", "question", "answer"]);
      },
    );
  });
});
