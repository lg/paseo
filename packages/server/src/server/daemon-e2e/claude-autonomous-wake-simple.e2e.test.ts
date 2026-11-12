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
  claudeToolResult,
  claudeToolUse,
  claudeTurnInit,
  createScriptedClaude,
  SCRIPTED_CLAUDE_SESSION_ID,
} from "../test-utils/scripted-claude-query.js";

const WAKE_TOKEN = "AUTONOMOUS_SIMPLE_WAKE";

// The turn Claude runs for the prompt: it starts `sleep 5` in the background and answers at once.
const SPAWN_TURN = [
  claudeTurnInit(),
  claudeAssistant([
    claudeToolUse("toolu_sleep", "Bash", { command: "sleep 5", run_in_background: true }),
  ]),
  {
    type: "system",
    subtype: "task_started",
    task_id: "sleep-task",
    tool_use_id: "toolu_sleep",
    task_type: "local_bash",
    description: "sleep 5",
    session_id: SCRIPTED_CLAUDE_SESSION_ID,
  },
  claudeToolResult("toolu_sleep", "Command running in background with ID: sleep-task"),
  claudeAssistant([claudeText("SPAWNED")]),
  claudeSuccessResult(),
];

// What Claude Code sends when the background command ends. None of it is a turn.
const BACKGROUND_TASK_ENDED = [
  {
    type: "system",
    subtype: "session_state_changed",
    state: "running",
    session_id: SCRIPTED_CLAUDE_SESSION_ID,
  },
  {
    type: "system",
    subtype: "task_notification",
    task_id: "sleep-task",
    tool_use_id: "toolu_sleep",
    status: "completed",
    summary: 'Background command "sleep 5" completed (exit code 0)',
    output_file: "/tmp/sleep-task.output",
    uuid: "sleep-task-notification",
    session_id: SCRIPTED_CLAUDE_SESSION_ID,
  },
];

// The scenario of claude-autonomous-wake-simple.real.e2e.test.ts, with the real ClaudeAgentClient
// on a scripted SDK query.
test("hello + background sleep returns idle, then wakes once on completion", async () => {
  const logger = pino({ level: "silent" });
  const cwd = mkdtempSync(path.join(tmpdir(), "daemon-claude-autonomous-simple-"));
  const claude = createScriptedClaude(() => SPAWN_TURN);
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
      title: "claude-autonomous-simple",
    });
    const fetchTimelineItems = async () => {
      const timeline = await client.fetchAgentTimeline(agent.id, {
        direction: "tail",
        limit: 0,
        projection: "canonical",
      });
      return timeline.entries.map((entry) => entry.item);
    };

    await client.sendMessage(agent.id, "Hello. Run sleep 5 in the background.");
    const firstFinish = await client.waitForFinish(agent.id, 10_000);
    expect(firstFinish.status).toBe("idle");

    const itemsAtIdle = await fetchTimelineItems();
    expect(itemsAtIdle).toContainEqual(
      expect.objectContaining({ type: "assistant_message", text: "SPAWNED" }),
    );
    expect(itemsAtIdle).toContainEqual(
      expect.objectContaining({ type: "tool_call", name: "Bash" }),
    );

    // Every status change the client is told about from here on.
    const statusChanges: string[] = [];
    let lastStatus: string = firstFinish.status;
    client.on("agent_update", (message) => {
      if (message.type !== "agent_update" || message.payload.kind !== "upsert") return;
      const { id, status } = message.payload.agent;
      if (id !== agent.id || status === lastStatus) return;
      lastStatus = status;
      statusChanges.push(status);
    });

    // The command ending is not a turn: its notification reaches the timeline while the agent
    // stays idle.
    claude.emit(...BACKGROUND_TASK_ENDED);
    await expect
      .poll(fetchTimelineItems)
      .toContainEqual(expect.objectContaining({ type: "tool_call", name: "task_notification" }));
    expect((await client.fetchAgent({ agentId: agent.id }))?.agent.status).toBe("idle");
    expect(statusChanges).toEqual([]);

    // Claude then starts a turn of its own to react to it.
    claude.emit(claudeTurnInit(), claudeAssistant([claudeText(WAKE_TOKEN)]));
    await client.waitForAgentUpsert(agent.id, (snapshot) => snapshot.status === "running", 10_000);

    claude.emit(claudeSuccessResult());
    const autonomousFinish = await client.waitForFinish(agent.id, 10_000);
    expect(autonomousFinish.status).toBe("idle");

    expect(await fetchTimelineItems()).toContainEqual(
      expect.objectContaining({ type: "assistant_message", text: WAKE_TOKEN }),
    );
    // One wake, and no prompt caused it.
    await expect.poll(() => statusChanges).toEqual(["running", "idle"]);
    expect(claude.prompts).toEqual(["Hello. Run sleep 5 in the background."]);
  } finally {
    await client.close().catch(() => undefined);
    await daemon.close().catch(() => undefined);
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);
