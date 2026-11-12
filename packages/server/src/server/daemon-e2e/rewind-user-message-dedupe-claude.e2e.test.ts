import { mkdtempSync, rmSync } from "node:fs";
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
} from "../test-utils/scripted-claude-query.js";

// The scenario of rewind-user-message-dedupe-claude.real.e2e.test.ts, with the real
// ClaudeAgentClient on a scripted SDK query.
test("emits /rewind user message once in persisted timeline", async () => {
  const logger = pino({ level: "silent" });
  const cwd = mkdtempSync(path.join(tmpdir(), "daemon-rewind-dedupe-claude-"));
  const claude = createScriptedClaude(() => [
    claudeTurnInit(),
    claudeAssistant([claudeText("READY")]),
    claudeSuccessResult(),
  ]);
  const daemon = await createTestPaseoDaemon({
    agentClients: {
      claude: new ClaudeAgentClient({
        discoverModels: discoverTestClaudeModels,
        logger,
        queryFactory: claude.queryFactory,
        resolveBinary: async () => "/test/claude/bin",
      }),
    },
    logger,
  });
  const client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });

  try {
    await client.connect();
    await client.fetchAgents({ subscribe: {} });

    const agent = await client.createAgent({
      provider: "claude",
      model: "claude-sonnet-4-6",
      cwd,
      title: "rewind-user-message-dedupe-claude",
    });

    await client.sendMessage(agent.id, "Reply with exactly: READY");
    const initialResult = await client.waitForFinish(agent.id, 10_000);
    expect(initialResult.status).toBe("idle");

    await client.sendMessage(agent.id, "/rewind");
    const rewindResult = await client.waitForFinish(agent.id, 10_000);
    expect(rewindResult.status).toBe("idle");

    const timeline = await client.fetchAgentTimeline(agent.id, {
      direction: "tail",
      limit: 0,
      projection: "canonical",
    });
    const items = timeline.entries.map((entry) => entry.item);
    const rewindUserMessages = items.filter(
      (item) => item.type === "user_message" && item.text.trim() === "/rewind",
    );
    expect(rewindUserMessages).toHaveLength(1);

    // Paseo runs the command itself: Claude is asked to rewind its files and never sees a prompt.
    expect(claude.prompts).toEqual(["Reply with exactly: READY"]);
    expect(claude.rewoundTo).toHaveLength(1);
    expect(items.at(-1)).toEqual({
      type: "assistant_message",
      text: `Rewound tracked files to message ${claude.rewoundTo[0]}.`,
    });
  } finally {
    await client.close();
    await daemon.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);
