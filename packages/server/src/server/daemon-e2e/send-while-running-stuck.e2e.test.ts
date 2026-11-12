import { describe, test, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { createTestPaseoDaemon } from "../test-utils/paseo-daemon.js";
import { DaemonClient } from "../test-utils/daemon-client.js";
import { applyAgentInputProcessingTransition } from "./send-while-running-stuck-test-utils.js";

// The same scenario as the two .real files beside this one, on the fake agent clients the test
// daemon uses by default. What is under test is the daemon's and client's bookkeeping.
const PROVIDERS = [
  { provider: "codex", model: "gpt-5.4-mini" },
  { provider: "claude", model: "haiku" },
] as const;

describe("daemon E2E - send while running recovery", () => {
  test.each(PROVIDERS)(
    "clears input processing when the interrupt transition is missed ($provider)",
    async ({ provider, model }) => {
      const cwd = mkdtempSync(path.join(tmpdir(), "daemon-stuck-"));
      const daemon = await createTestPaseoDaemon();
      const url = `ws://127.0.0.1:${daemon.port}/ws`;
      const primary = new DaemonClient({ url });
      const secondary = new DaemonClient({ url });

      try {
        await primary.connect();
        await secondary.connect();
        await primary.fetchAgents({ subscribe: {} });
        await secondary.fetchAgents({ subscribe: {} });

        const agent = await primary.createAgent({
          cwd,
          title: `stuck-repro-${provider}`,
          provider,
          model,
        });

        await primary.sendMessage(agent.id, "Run: sleep 5");
        await primary.waitForAgentUpsert(
          agent.id,
          (snapshot) => snapshot.status === "running",
          30_000,
        );

        let isProcessing = true;
        let previousIsRunning = true;
        let latestUpdatedAt = Date.now();

        await primary.close();

        await secondary.sendMessage(agent.id, "Reply with exactly: state saved");
        await secondary.waitForAgentUpsert(
          agent.id,
          (snapshot) => snapshot.status === "running",
          30_000,
        );

        const reconnected = new DaemonClient({ url });
        try {
          await reconnected.connect();
          const applySnapshot = (
            snapshot: Parameters<typeof applyAgentInputProcessingTransition>[0]["snapshot"],
          ) => {
            const next = applyAgentInputProcessingTransition({
              snapshot,
              currentIsProcessing: isProcessing,
              previousIsRunning,
              latestUpdatedAt,
            });
            isProcessing = next.isProcessing;
            previousIsRunning = next.previousIsRunning;
            latestUpdatedAt = next.latestUpdatedAt;
          };

          reconnected.on("agent_update", (message) => {
            if (message.type !== "agent_update" || message.payload.kind !== "upsert") return;
            if (message.payload.agent.id !== agent.id) return;
            applySnapshot(message.payload.agent);
          });

          const initial = await reconnected.fetchAgents({ subscribe: {} });
          const hydratedSnapshot = initial.entries.find(
            (candidate) => candidate.agent.id === agent.id,
          )?.agent;
          if (hydratedSnapshot) applySnapshot(hydratedSnapshot);

          await secondary.waitForFinish(agent.id, 60_000);
          const finalResult = await secondary.fetchAgent({ agentId: agent.id });
          if (finalResult) applySnapshot(finalResult.agent);

          // Sending while running should clear processing even if reconnect misses the
          // not-running -> running transition.
          expect(isProcessing).toBe(false);
        } finally {
          await reconnected.close();
        }
      } finally {
        await secondary.close();
        await daemon.close();
        rmSync(cwd, { recursive: true, force: true });
      }
    },
    120_000,
  );
});
