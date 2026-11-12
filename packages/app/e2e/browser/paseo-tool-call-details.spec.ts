import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import {
  completeMockTurn,
  openAgentRoute,
  seedMockAgentWorkspace,
} from "../support/helpers/mock-agent";

// The mock reports these calls in the shape Codex gives Paseo's own MCP tools. Nothing runs:
// the ids and paths below are the mock's script.
const PROMPT = "Emit synthetic Paseo tool calls.";
const GREETING = "Say hello back.";

interface ToolCallExpectation {
  label: string;
  readable: string[];
}

const TOOL_CALLS: ToolCallExpectation[] = [
  {
    label: "Create workspace",
    readable: [
      "Details",
      "Presentation QA workspace",
      "/tmp/paseo-mock-load/presentation-workspace",
      "local",
      "Result",
      "wks_mock_presentation",
    ],
  },
  {
    label: "Create agent",
    readable: ["Prompt", GREETING, "Greeting child", "mock/e2e-fast-stream", "Result", "running"],
  },
  {
    label: "Send message",
    readable: ["Prompt", GREETING, "Agent", "Result", "Last message", "Hello!"],
  },
  {
    label: "Create schedule",
    readable: [
      "Prompt",
      GREETING,
      "0 0 1 1 *",
      "Europe/Berlin",
      "Greeting schedule",
      "Maximum runs",
      "Result",
      "Next run",
    ],
  },
  {
    label: "Create heartbeat",
    readable: ["Prompt", GREETING, "0 0 1 1 *", "Europe/Berlin", "Greeting heartbeat", "Result"],
  },
  {
    label: "Archive workspace",
    readable: ["Details", "Workspace", "Result", "Archived agents", "Removed directory", "No"],
  },
];

async function expectReadableDetails(page: Page, call: ToolCallExpectation): Promise<void> {
  const badge = page.getByTestId("tool-call-badge").filter({ hasText: call.label }).last();
  await expect(badge).toBeVisible({ timeout: 30_000 });
  await badge.scrollIntoViewIfNeeded();
  await badge.click();
  for (const text of call.readable) {
    await expect(badge).toContainText(text);
  }
  // Inputs and results are laid out as labelled fields, never as the raw JSON the tool returned.
  await expect(badge).not.toContainText('{"');
  await expect(badge).not.toContainText("structuredContent");
  await badge.click();
}

test.describe("Paseo tool-call details", () => {
  test("renders owned tool inputs and results as readable text", async ({ page }) => {
    test.setTimeout(120_000);
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "paseo-tool-call-details-",
      title: "Paseo tool-call details",
    });

    try {
      await openAgentRoute(page, agent);
      await completeMockTurn(page, agent, PROMPT);
      await expect(
        page
          .getByTestId("assistant-message")
          .filter({ hasText: "Synthetic Paseo tool calls complete" }),
      ).toBeVisible({ timeout: 30_000 });
      await page.setViewportSize({ width: 1280, height: 1600 });

      for (const call of TOOL_CALLS) {
        await expectReadableDetails(page, call);
      }
    } finally {
      await agent.cleanup();
    }
  });
});
