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

// The scenario of model-resolution-on-init.real.e2e.test.ts, with the real ClaudeAgentClient on a
// scripted SDK query.
test("runtimeInfo.model is set as soon as the agent starts running, not after turn completes", async () => {
  const logger = pino({ level: "silent" });
  const cwd = mkdtempSync(path.join(tmpdir(), "daemon-claude-model-init-"));
  // The turn stays open until the test sends its result, so the model has to arrive mid-turn.
  const claude = createScriptedClaude(() => [
    claudeTurnInit("claude-haiku-5-5"),
    claudeAssistant([claudeText("OK")]),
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

    const catalog = await client.listProviderModels("claude", { cwd });
    const catalogModelIds = catalog.models?.map((model) => model.id);

    // No model is configured, so the agent starts on the catalog's default, and the one Claude
    // reports on init has to replace it while the turn is still open.
    const agent = await client.createAgent({ provider: "claude", cwd, title: "model-init-test" });
    expect(agent.runtimeInfo?.model).not.toBe("claude-haiku-5-5");

    await client.sendMessage(agent.id, "Reply with exactly: OK");

    const snapshot = await client.waitForAgentUpsert(
      agent.id,
      (candidate) => candidate.runtimeInfo?.model === "claude-haiku-5-5",
      10_000,
    );

    expect(snapshot.runtimeInfo?.model).toBe("claude-haiku-5-5");
    expect(catalogModelIds).toContain(snapshot.runtimeInfo?.model);
    expect(snapshot.status).toBe("running");

    claude.emit(claudeSuccessResult());
    const finish = await client.waitForFinish(agent.id, 10_000);
    expect(finish.status).toBe("idle");
  } finally {
    await client.close();
    await daemon.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);
