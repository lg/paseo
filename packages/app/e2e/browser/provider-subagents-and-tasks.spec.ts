import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import {
  completeMockTurn,
  openAgentRoute,
  seedMockAgentWorkspace,
} from "../support/helpers/mock-agent";
import { openSubagentsTrack } from "../support/helpers/subagents";
import {
  expectCompletedTaskActivity,
  expectTaskListEntries,
  openCompletedTaskList,
} from "../support/helpers/task-list";

// The mock scripts a native subagent named sentinel_child that starts nested_child itself.
const SUBAGENTS_PROMPT = "Emit synthetic provider subagents.";
const ROOT_REPLY = "Synthetic provider subagents complete";
const TASKS_PROMPT = "Emit synthetic task progress.";
const TASKS = ["Mock inventory alpha", "Mock inventory beta"];

// Each row carries a facts line whose test id shares the row's prefix.
function trackRows(page: Page): Locator {
  return page.locator(
    '[data-testid^="subagents-track-row-"]:not([data-testid^="subagents-track-row-facts-"])',
  );
}

function subagentPanel(page: Page): Locator {
  return page.getByTestId("provider-subagent-panel").filter({ visible: true });
}

/** The open track lists exactly one subagent, the one its owner started. */
async function expectOnlySubagent(page: Page, name: string): Promise<Locator> {
  await expect(trackRows(page)).toHaveCount(1, { timeout: 30_000 });
  await expect(trackRows(page).first()).toContainText(name);
  return trackRows(page).first();
}

async function expectSubagentTranscript(page: Page, sentinel: string): Promise<void> {
  const panel = subagentPanel(page);
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId("user-message").filter({ hasText: sentinel })).toBeVisible();
  await expect(panel.getByTestId("assistant-message").filter({ hasText: sentinel })).toBeVisible();
  await expect(panel.getByText("Start chatting with this agent...", { exact: true })).toHaveCount(
    0,
  );
}

async function expectNestedOwnership(page: Page): Promise<void> {
  await openSubagentsTrack(page);
  await (await expectOnlySubagent(page, "sentinel_child")).click();
  // Choosing a row is a menu selection: the track panel goes with it.
  await expect(page.getByTestId("subagents-track-header-panel")).toBeHidden();
  await expectSubagentTranscript(page, "MOCK_CHILD_SENTINEL");
  await expect(subagentPanel(page)).not.toContainText("MOCK_NESTED_SENTINEL");

  // The child's own track owns the grandchild.
  await subagentPanel(page).getByTestId("subagents-track-header").click();
  await expect(page.getByTestId("subagents-track-header-panel")).toBeVisible();
  await (await expectOnlySubagent(page, "nested_child")).click();
  await expectSubagentTranscript(page, "MOCK_NESTED_SENTINEL");
  await expect(subagentPanel(page)).not.toContainText("MOCK_CHILD_SENTINEL");
}

test.describe("Provider subagents and task list", () => {
  test.describe.configure({ timeout: 120_000 });

  test("native subagents open from the track with nested ownership, live and after a reopen", async ({
    page,
  }) => {
    // Reopening rebuilds the subagents from provider history, which this model keeps.
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "provider-subagents-",
      title: "Provider subagents",
      model: "e2e-resumable-stream",
    });

    try {
      await openAgentRoute(page, agent);
      await completeMockTurn(page, agent, SUBAGENTS_PROMPT);
      await expectNestedOwnership(page);

      await agent.client.refreshAgent(agent.agentId);
      await page.reload();
      await page.getByTestId(`workspace-tab-agent_${agent.agentId}`).first().click();
      await expect(
        page.getByTestId("assistant-message").filter({ hasText: ROOT_REPLY }).last(),
      ).toBeVisible({ timeout: 30_000 });
      await expectNestedOwnership(page);
    } finally {
      await agent.cleanup();
    }
  });

  test("a subagent's callout returns to its parent, where finished subagents can be archived", async ({
    page,
  }) => {
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "provider-subagents-archive-",
      title: "Provider subagents archive",
    });

    try {
      await openAgentRoute(page, agent);
      await completeMockTurn(page, agent, SUBAGENTS_PROMPT);
      await openSubagentsTrack(page);
      await (await expectOnlySubagent(page, "sentinel_child")).click();
      await expectSubagentTranscript(page, "MOCK_CHILD_SENTINEL");

      // A provider subagent has no composer; its callout is the way back to the parent.
      await page.getByTestId("parent-agent-callout-open").click();
      await expect(
        page.getByTestId("assistant-message").filter({ hasText: ROOT_REPLY }).last(),
      ).toBeVisible({ timeout: 30_000 });
      // The child's pane stays mounted behind the parent's, with a track of its own.
      await page.getByTestId("subagents-track-header").filter({ visible: true }).click();
      const archiveFinished = page.getByTestId("subagents-track-archive-finished");
      await expect(archiveFinished).toBeVisible({ timeout: 30_000 });
      await archiveFinished.click();
      await expect(trackRows(page)).toHaveCount(0, { timeout: 30_000 });
    } finally {
      await agent.cleanup();
    }
  });

  test("provider task updates show as progress above the composer", async ({ page }) => {
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "provider-task-list-",
      title: "Provider task list",
    });

    try {
      await openAgentRoute(page, agent);
      await completeMockTurn(page, agent, TASKS_PROMPT);
      await openCompletedTaskList(page, TASKS.length);
      await expectTaskListEntries(page, TASKS);
      await expectCompletedTaskActivity(page, TASKS);
      // Task updates are not a plan to approve.
      await expect(page.getByTestId("timeline-plan-card")).toHaveCount(0);
    } finally {
      await agent.cleanup();
    }
  });
});
