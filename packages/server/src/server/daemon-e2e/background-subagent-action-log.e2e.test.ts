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
  type ClaudeFrame,
  claudeSuccessResult,
  claudeText,
  claudeToolResult,
  claudeToolUse,
  claudeTurnInit,
  createScriptedClaude,
  SCRIPTED_CLAUDE_SESSION_ID,
} from "../test-utils/scripted-claude-query.js";

interface BackgroundChild {
  toolUseId: string;
  taskId: string;
  description: string;
  prompt: string;
  command: string;
}

const LIST_FILES: BackgroundChild = {
  toolUseId: "toolu_list_files",
  taskId: "task-list-files",
  description: "List files",
  prompt: "Run ls -1, then reply with the number of entries.",
  command: "ls -1",
};
const PRINT_CWD: BackgroundChild = {
  toolUseId: "toolu_print_cwd",
  taskId: "task-print-cwd",
  description: "Print cwd",
  prompt: "Run pwd, then reply with the path.",
  command: "pwd",
};
const CHILDREN = [LIST_FILES, PRINT_CWD];

function taskFrame(child: BackgroundChild, subtype: string, fields: ClaudeFrame): ClaudeFrame {
  return {
    type: "system",
    subtype,
    task_id: child.taskId,
    session_id: SCRIPTED_CLAUDE_SESSION_ID,
    ...fields,
  };
}

// The parent's turn: it launches both children in the background and ends without waiting.
const LAUNCH_TURN = [
  claudeTurnInit(),
  claudeAssistant(
    CHILDREN.map((child) =>
      claudeToolUse(child.toolUseId, "Agent", {
        subagent_type: "general-purpose",
        description: child.description,
        prompt: child.prompt,
        run_in_background: true,
      }),
    ),
  ),
  ...CHILDREN.map((child) =>
    taskFrame(child, "task_started", {
      tool_use_id: child.toolUseId,
      task_type: "local_agent",
      subagent_type: "general-purpose",
      description: child.description,
      prompt: child.prompt,
    }),
  ),
  ...CHILDREN.map((child) =>
    claudeToolResult(child.toolUseId, "Async agent launched successfully."),
  ),
  claudeAssistant([claudeText("launched")]),
  claudeSuccessResult(),
];

// A child's own work. Claude Code streams it after the parent's turn has ended.
function childRunsCommand(child: BackgroundChild): ClaudeFrame[] {
  const bashId = `${child.toolUseId}_bash`;
  return [
    claudeAssistant([claudeToolUse(bashId, "Bash", { command: child.command })], child.toolUseId),
    claudeToolResult(bashId, "output", child.toolUseId),
  ];
}

function childFinishes(child: BackgroundChild): ClaudeFrame[] {
  return [
    claudeAssistant([claudeText("done")], child.toolUseId),
    taskFrame(child, "task_updated", { patch: { status: "completed" } }),
    taskFrame(child, "task_notification", { tool_use_id: child.toolUseId, status: "completed" }),
  ];
}

// The scenario of background-subagent-action-log.real.e2e.test.ts, with the real ClaudeAgentClient
// on a scripted SDK query.
test("background children keep their actions after the parent finishes (#6253)", async () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "paseo-background-card-"));
  const logger = pino({ level: "silent" });
  const claude = createScriptedClaude(() => LAUNCH_TURN);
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
      model: "claude-sonnet-4-6",
      cwd,
      title: "Background action log",
    });
    const fetchSubagentCardIds = async () => {
      const timeline = await client.fetchAgentTimeline(agent.id, {
        direction: "tail",
        limit: 0,
        projection: "projected",
      });
      return timeline.entries
        .map((row) => row.item)
        .filter((item) => item.type === "tool_call" && item.detail?.type === "sub_agent")
        .map((item) => (item.type === "tool_call" ? item.callId : null));
    };

    await client.sendMessage(agent.id, "Launch two background agents and end your turn.");
    const finish = await client.waitForFinish(agent.id, 10_000);
    expect(finish.status).toBe("idle");
    expect(await fetchSubagentCardIds()).toEqual([LIST_FILES.toolUseId, PRINT_CWD.toolUseId]);

    // The children work on after the parent's turn, interleaved as two live agents would be.
    claude.emit(
      ...childRunsCommand(LIST_FILES),
      ...childRunsCommand(PRINT_CWD),
      ...childFinishes(LIST_FILES),
      ...childFinishes(PRINT_CWD),
    );
    await expect
      .poll(async () => {
        const { subagents } = await client.listProviderSubagents(agent.id);
        return subagents.map((child) => child.status);
      })
      .toEqual(["completed", "completed"]);

    // Each child's own timeline holds the command it ran.
    const { subagents } = await client.listProviderSubagents(agent.id);
    const commandsByChild: Record<string, unknown[]> = {};
    for (const child of subagents) {
      const timeline = await client.fetchProviderSubagentTimeline(agent.id, child.id, {
        direction: "tail",
        limit: 0,
      });
      commandsByChild[child.description ?? ""] = timeline.rows
        .map((row) => row.item)
        .filter((item) => item.type === "tool_call" && item.name === "Bash")
        .map((item) => (item.type === "tool_call" ? item.detail : null));
    }
    expect(commandsByChild).toEqual({
      "List files": [expect.objectContaining({ type: "shell", command: "ls -1" })],
      "Print cwd": [expect.objectContaining({ type: "shell", command: "pwd" })],
    });

    // The late child frames add no card to the parent and drop none.
    expect(await fetchSubagentCardIds()).toEqual([LIST_FILES.toolUseId, PRINT_CWD.toolUseId]);
    expect((await client.fetchAgent({ agentId: agent.id }))?.agent.status).toBe("idle");
  } finally {
    await client.close();
    await daemon.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);
