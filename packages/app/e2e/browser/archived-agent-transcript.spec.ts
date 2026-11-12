import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { fetchAgentArchivedAt } from "../support/helpers/archive-tab";
import { expectComposerEditable } from "../support/helpers/composer";
import {
  archiveAgentAndOpenCold,
  completeMockTurn,
  openAgentRoute,
  reloadWithoutAgentCache,
  seedMockAgentWorkspace,
} from "../support/helpers/mock-agent";
import {
  archiveWorkspaceFromDaemon,
  connectNewWorkspaceDaemonClient,
  createWorktreeViaDaemon,
  openProjectViaDaemon,
} from "../support/helpers/new-workspace";
import { assertChatTranscript } from "../support/helpers/rewind-flow";
import { connectSeedClient } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";
import { createTempGitRepo } from "../support/helpers/workspace";
import { openArchivedWorkspaceRow } from "../support/helpers/workspace-recovery";

// The daemon drops an agent's transcript when the agent is archived and rebuilds it from the
// provider's history. This model is the mock that keeps its history across that resume.
const MODEL = "e2e-resumable-stream";
const INITIAL_PROMPT = "Emit synthetic reply ARCHIVE_TIMELINE_SENTINEL";
const INITIAL_REPLY = "ARCHIVE_TIMELINE_SENTINEL";
const FOLLOW_UP_PROMPT = "Emit synthetic reply UNARCHIVED_SENTINEL";
const FOLLOW_UP_REPLY = "UNARCHIVED_SENTINEL";

const FIRST_TURN = [
  { role: "user", text: INITIAL_PROMPT },
  { role: "assistant", text: INITIAL_REPLY },
] as const;
const BOTH_TURNS = [
  ...FIRST_TURN,
  { role: "user", text: FOLLOW_UP_PROMPT },
  { role: "assistant", text: FOLLOW_UP_REPLY },
] as const;

function agentTab(page: Page, agentId: string) {
  return page.getByTestId(`workspace-tab-agent_${agentId}`).filter({ visible: true }).first();
}

async function expectNoTimelineErrors(page: Page): Promise<void> {
  await expect(page.getByTestId("agent-load-error")).toHaveCount(0);
  await expect(page.getByTestId("agent-timeline-sync-error")).toHaveCount(0);
}

test.describe("Archived agent transcript", () => {
  test.describe.configure({ timeout: 120_000 });

  test("an archived agent opens with its transcript, then unarchives and takes a follow-up", async ({
    page,
  }) => {
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "archived-transcript-",
      title: "Archived transcript",
      model: MODEL,
    });

    try {
      await openAgentRoute(page, agent);
      await completeMockTurn(page, agent, INITIAL_PROMPT);
      await assertChatTranscript({ page }, [...FIRST_TURN]);

      await archiveAgentAndOpenCold(page, agent);
      await expect(agentTab(page, agent.agentId)).toBeVisible();
      await assertChatTranscript({ page }, [...FIRST_TURN]);
      await expectNoTimelineErrors(page);

      await page.getByRole("button", { name: "Unarchive", exact: true }).click();
      await expect(page.getByRole("button", { name: "Unarchive", exact: true })).toHaveCount(0, {
        timeout: 30_000,
      });
      await assertChatTranscript({ page }, [...FIRST_TURN]);

      await completeMockTurn(page, agent, FOLLOW_UP_PROMPT);
      await assertChatTranscript({ page }, [...BOTH_TURNS]);
      await expectNoTimelineErrors(page);
    } finally {
      await agent.cleanup();
    }
  });

  test("a restored worktree keeps its agent's transcript across a reload without agent cache", async ({
    page,
  }) => {
    const client = await connectSeedClient();
    const worktreeClient = await connectNewWorkspaceDaemonClient();
    const repo = await createTempGitRepo("archived-transcript-wt-");
    const projectKeys = new Set<string>();
    let worktreeDirectory: string | undefined;

    try {
      const project = await openProjectViaDaemon(worktreeClient, repo.path);
      projectKeys.add(project.projectKey);
      const worktree = await createWorktreeViaDaemon(worktreeClient, {
        cwd: repo.path,
        slug: `transcript-${randomUUID().slice(0, 8)}`,
      });
      projectKeys.add(worktree.projectKey);
      worktreeDirectory = worktree.workspaceDirectory;
      const agent = await client.createAgent({
        provider: "mock",
        model: MODEL,
        modeId: "load-test",
        cwd: worktree.workspaceDirectory,
        workspaceId: worktree.workspaceId,
        title: "Restored transcript",
        initialPrompt: INITIAL_PROMPT,
      });
      const handle = { agentId: agent.id, client };
      expect((await client.waitForFinish(agent.id, 30_000)).status).toBe("idle");

      // Archive before this browser connects, so nothing it shows comes from its own cache.
      await archiveWorkspaceFromDaemon(worktreeClient, worktree.workspaceDirectory);
      await expect
        .poll(() => existsSync(worktree.workspaceDirectory), { timeout: 30_000 })
        .toBe(false);
      await expect
        .poll(() => fetchAgentArchivedAt(client, agent.id), { timeout: 30_000 })
        .not.toBeNull();

      await page.goto("/");
      await openArchivedWorkspaceRow(page, getServerId(), worktree.workspaceId);
      await expect(page.getByTestId("workspace-recovery-action")).toBeVisible({ timeout: 30_000 });
      await assertChatTranscript({ page }, [...FIRST_TURN]);

      await page.getByRole("button", { name: "Restore", exact: true }).click();
      await expect(page.getByTestId("workspace-recovery-action")).toHaveCount(0, {
        timeout: 60_000,
      });
      await expect
        .poll(() => existsSync(worktree.workspaceDirectory), { timeout: 30_000 })
        .toBe(true);
      await expect(agentTab(page, agent.id)).toHaveAttribute("aria-selected", "true");
      await assertChatTranscript({ page }, [...FIRST_TURN]);
      await expectComposerEditable(page);

      await reloadWithoutAgentCache(page);
      await expect(agentTab(page, agent.id)).toHaveAttribute("aria-selected", "true", {
        timeout: 30_000,
      });
      await assertChatTranscript({ page }, [...FIRST_TURN]);
      await expectNoTimelineErrors(page);

      await completeMockTurn(page, handle, FOLLOW_UP_PROMPT);
      await assertChatTranscript({ page }, [...BOTH_TURNS]);
    } finally {
      if (worktreeDirectory) {
        await archiveWorkspaceFromDaemon(worktreeClient, worktreeDirectory).catch(() => undefined);
      }
      for (const projectKey of projectKeys) {
        await worktreeClient.removeProject(projectKey).catch(() => undefined);
      }
      await client.close().catch(() => undefined);
      await worktreeClient.close().catch(() => undefined);
      await repo.cleanup().catch(() => undefined);
    }
  });
});
