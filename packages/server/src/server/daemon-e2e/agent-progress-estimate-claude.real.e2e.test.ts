import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";

import { createTestPaseoDaemon } from "../test-utils/paseo-daemon.js";
import { DaemonClient } from "../test-utils/daemon-client.js";
import {
  canRunRealProvider,
  createRealProviderClients,
  getRealProviderConfig,
} from "./real-provider-test-config.js";

const STEPS = 40;
const COUNTER_COMMAND = `for i in $(seq 1 ${STEPS}); do echo "step $i/${STEPS}"; sleep 1; done`;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("daemon E2E (real claude) - agent progress estimate", () => {
  let canRun = false;

  beforeAll(async () => {
    canRun = await canRunRealProvider("claude");
  });

  beforeEach((context) => {
    if (!canRun) {
      context.skip();
    }
  });

  test("estimates a background shell job from its output", async () => {
    const logger = pino({ level: "silent" });
    const cwd = mkdtempSync(path.join(tmpdir(), "daemon-progress-estimate-real-claude-"));
    const daemon = await createTestPaseoDaemon({
      agentClients: createRealProviderClients(["claude"], logger),
      logger,
    });
    const client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });

    try {
      await client.connect();
      await client.fetchAgents({ subscribe: {} });
      const agent = await client.createAgent({
        cwd,
        title: "progress-estimate-real",
        ...getRealProviderConfig("claude"),
      });

      await client.sendMessage(
        agent.id,
        [
          "Use the Bash tool with run_in_background set to true to run exactly this command:",
          COUNTER_COMMAND,
          "Do not wait for it or check on it. Reply with exactly STARTED right after launching it.",
        ].join("\n"),
      );
      await client.waitForAgentUpsert(
        agent.id,
        (snapshot) => (snapshot.backgroundTasks?.length ?? 0) > 0,
        120_000,
      );
      // Let the job get roughly a third of the way through.
      await sleep(14_000);

      const startedAt = Date.now();
      const estimate = await client.estimateAgentProgress(agent.id);
      const elapsedMs = Date.now() - startedAt;
      console.log("background estimate", { ...estimate, elapsedMs });

      expect(estimate.percent).not.toBeNull();
      expect(estimate.percent).toBeGreaterThanOrEqual(10);
      expect(estimate.percent).toBeLessThanOrEqual(80);
      expect(estimate.summary).toBeTruthy();
    } finally {
      await client.close().catch(() => undefined);
      await daemon.close();
      rmSync(cwd, { recursive: true, force: true });
    }
  }, 300_000);
});
