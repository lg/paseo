import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";
import { describe, expect, test } from "vitest";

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

// Claude Code names the running model its own way: with a context suffix, without the release
// date the catalog lists it under, or behind a gateway prefix.
const RUNTIME_MODELS = [
  { reported: "claude-opus-5-5[1m]", catalogId: "claude-opus-5-5" },
  { reported: "claude-haiku-4-5", catalogId: "claude-haiku-4-5-20251001" },
  { reported: "us.anthropic.claude-sonnet-4-6-v1:0", catalogId: "claude-sonnet-4-6" },
];

// The scenario of model-runtime-reconcile-claude.real.e2e.test.ts, with the real ClaudeAgentClient
// on a scripted SDK query.
describe("daemon E2E (claude) - runtime model reconciliation", () => {
  test.each(RUNTIME_MODELS)(
    "normalizes runtime model $reported to a model ID exposed by the provider catalog",
    async ({ reported, catalogId }) => {
      const logger = pino({ level: "silent" });
      const cwd = mkdtempSync(path.join(tmpdir(), "daemon-claude-runtime-model-reconcile-"));
      const claude = createScriptedClaude(() => [
        claudeTurnInit(reported),
        claudeAssistant([claudeText("OK")]),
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

        const modelsResult = await client.listProviderModels("claude", { cwd });
        expect(modelsResult.error).toBeNull();
        const modelIds = modelsResult.models?.map((model) => model.id);

        const agent = await client.createAgent({
          provider: "claude",
          cwd,
          title: "claude-runtime-model-reconcile",
        });

        await client.sendMessage(agent.id, "Reply with exactly: OK");
        const finish = await client.waitForFinish(agent.id, 10_000);
        expect(finish.status).toBe("idle");

        const snapshot = await client.fetchAgent({ agentId: agent.id });
        const runtimeModelId = snapshot?.agent.runtimeInfo?.model;
        expect(runtimeModelId).toBe(catalogId);
        expect(modelIds).toContain(runtimeModelId);
      } finally {
        await client.close();
        await daemon.close();
        rmSync(cwd, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
