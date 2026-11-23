import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";
import { expect, test } from "vitest";

import { ClaudeAgentClient } from "../agent/providers/claude/agent.js";
import { discoverTestClaudeModels } from "../agent/providers/claude/model-catalog.fixture.js";
import { DaemonClient } from "../test-utils/daemon-client.js";
import { createTestPaseoDaemon } from "../test-utils/paseo-daemon.js";
import {
  claudeAssistant,
  claudeSuccessResult,
  claudeText,
  claudeTurnInit,
  createScriptedClaude,
  SCRIPTED_CLAUDE_SESSION_ID,
} from "../test-utils/scripted-claude-query.js";

// The scenario of claude-thinking-memory.real.e2e.test.ts, with the real ClaudeAgentClient on a
// scripted SDK query. Switching between effort levels applies live via flag settings without
// restarting the query; clearing back to default restarts the query and resumes the same session.
test("changing thinking effort resumes the same Claude session", async () => {
  const logger = pino({ level: "silent" });
  const cwd = await mkdtemp(path.join(tmpdir(), "claude-thinking-memory-"));
  const claude = createScriptedClaude(() => [
    claudeTurnInit("claude-sonnet-5-5"),
    claudeAssistant([claudeText("ACK")]),
    claudeSuccessResult(),
  ]);
  const daemon = await createTestPaseoDaemon({
    logger,
    agentClients: {
      claude: new ClaudeAgentClient({
        discoverModels: discoverTestClaudeModels,
        logger,
        queryFactory: claude.queryFactory,
        resolveBinary: async () => "/test/claude/bin",
      }),
    },
  });
  const client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
  try {
    await client.connect();
    await client.fetchAgents({ subscribe: {} });
    const agent = await client.createAgent({
      provider: "claude",
      model: "sonnet",
      thinkingOptionId: "high",
      cwd,
    });
    await client.sendMessage(agent.id, "Remember the code phrase PASEO_MEMORY_56.");
    expect((await client.waitForFinish(agent.id, 10_000)).status).toBe("idle");

    expect(await client.setAgentThinkingOption(agent.id, "low")).toBeNull();
    await client.sendMessage(agent.id, "What code phrase did I ask you to remember?");
    expect((await client.waitForFinish(agent.id, 10_000)).status).toBe("idle");

    expect(claude.flagSettings).toEqual([{ effortLevel: "low" }]);
    expect(claude.queries.map(({ effort, resume }) => ({ effort, resume }))).toEqual([
      { effort: "high", resume: undefined },
    ]);

    expect(await client.setAgentThinkingOption(agent.id, null)).toBeNull();
    await client.sendMessage(agent.id, "Confirm the code phrase again.");
    expect((await client.waitForFinish(agent.id, 10_000)).status).toBe("idle");

    expect(claude.queries.map(({ effort, resume }) => ({ effort, resume }))).toEqual([
      { effort: "high", resume: undefined },
      { effort: undefined, resume: SCRIPTED_CLAUDE_SESSION_ID },
    ]);
    expect(claude.prompts).toHaveLength(3);
  } finally {
    await client.close();
    await daemon.close();
    await rm(cwd, { recursive: true, force: true });
  }
}, 60_000);
