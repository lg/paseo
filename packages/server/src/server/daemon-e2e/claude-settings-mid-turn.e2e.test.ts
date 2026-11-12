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
  claudeToolResult,
  claudeToolUse,
  claudeTurnInit,
  createScriptedClaude,
} from "../test-utils/scripted-claude-query.js";

const COMMAND = "python3 -c 'import time; time.sleep(20); print(1)'";

// The scenario of claude-settings-mid-turn.real.e2e.test.ts, with the real ClaudeAgentClient on a
// scripted SDK query. The command "runs" for as long as the script holds back its result.
test("changing thinking then mode preserves a foreground Claude command", async () => {
  const logger = pino({ level: "silent" });
  const cwd = await mkdtemp(path.join(tmpdir(), "claude-settings-mid-turn-"));
  const claude = createScriptedClaude(() => [
    claudeTurnInit("claude-haiku-5-5"),
    claudeAssistant([claudeToolUse("toolu_sleep", "Bash", { command: COMMAND })]),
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
  await client.connect();
  await client.fetchAgents({ subscribe: {} });
  const agent = await client.createAgent({
    provider: "claude",
    model: "haiku",
    modeId: "auto",
    thinkingOptionId: "low",
    cwd,
  });
  const commandStatus = async () => {
    const timeline = await client.fetchAgentTimeline(agent.id, { limit: 100 });
    return timeline.entries
      .map(({ item }) => item)
      .find(
        (item) =>
          item.type === "tool_call" &&
          item.detail.type === "shell" &&
          item.detail.command === COMMAND,
      )?.status;
  };
  try {
    await client.sendMessage(agent.id, "Run the sleep command in the foreground, then reply DONE.");
    await expect.poll(commandStatus, { timeout: 10_000 }).toBe("running");

    const notice = await client.setAgentThinkingOption(agent.id, "medium");
    expect(notice).toEqual({ type: "warning", message: "Thinking level applies next turn" });
    await client.setAgentMode(agent.id, "acceptEdits");

    expect(claude.permissionModes).toEqual(["acceptEdits"]);
    expect(claude.queries).toHaveLength(1);
    expect(await commandStatus()).toBe("running");

    claude.emit(
      claudeToolResult("toolu_sleep", "1"),
      claudeAssistant([claudeText("DONE")]),
      claudeSuccessResult(),
    );
    expect((await client.waitForFinish(agent.id, 10_000)).status).toBe("idle");
    expect(await commandStatus()).toBe("completed");
    expect(claude.queries).toHaveLength(1);
  } finally {
    await client.close();
    await daemon.close();
    await rm(cwd, { recursive: true, force: true });
  }
}, 60_000);
