import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTestLogger } from "../../test-utils/test-logger.js";
import { AgentManager } from "./agent-manager.js";
import {
  REPLY_SUGGESTIONS_SYSTEM_PROMPT,
  type ReplySuggestionsLogEvent,
} from "./reply-suggestions.js";
import type {
  AgentCapabilityFlags,
  AgentClient,
  AgentPersistenceHandle,
  AgentPromptInput,
  AgentProvider,
  AgentRunOptions,
  AgentRunResult,
  AgentSession,
  AgentSessionConfig,
  AgentStreamEvent,
} from "./agent-sdk-types.js";

const TEST_CAPABILITIES: AgentCapabilityFlags = {
  supportsStreaming: true,
  supportsSessionPersistence: false,
  supportsDynamicModes: false,
  supportsMcpServers: false,
  supportsReasoningStream: false,
  supportsToolInvocations: false,
};

class ScriptedSession implements AgentSession {
  readonly provider: AgentProvider = "claude";
  readonly capabilities = TEST_CAPABILITIES;
  readonly id = "scripted-session";
  private readonly turns: AgentStreamEvent[][];
  private readonly listeners = new Set<(event: AgentStreamEvent) => void>();
  private turnIndex = 0;

  constructor(turns: AgentStreamEvent[][]) {
    this.turns = turns;
  }

  async run(_prompt: AgentPromptInput, _options?: AgentRunOptions): Promise<AgentRunResult> {
    return { sessionId: this.id, finalText: "", timeline: [] };
  }

  async *stream(
    _prompt: AgentPromptInput,
    _options?: AgentRunOptions,
  ): AsyncGenerator<AgentStreamEvent> {}

  async startTurn(
    _prompt: AgentPromptInput,
    options?: AgentRunOptions,
  ): Promise<{ turnId: string }> {
    const turnId = options?.turnId ?? `turn-${this.turnIndex + 1}`;
    const events = this.turns[this.turnIndex++] ?? [];
    queueMicrotask(() => {
      for (const event of events) {
        const stamped = { ...event, turnId } as AgentStreamEvent;
        for (const listener of this.listeners) {
          listener(stamped);
        }
      }
    });
    return { turnId };
  }

  async *streamHistory(): AsyncGenerator<AgentStreamEvent> {}

  subscribe(listener: (event: AgentStreamEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async interrupt(): Promise<void> {}
  async close(): Promise<void> {}
  async getAvailableModes() {
    return [];
  }
  async getCurrentMode() {
    return null;
  }
  async setMode(): Promise<void> {}
  getPendingPermissions() {
    return [];
  }
  async respondToPermission(): Promise<void> {}
  describePersistence(): AgentPersistenceHandle | null {
    return null;
  }
}

function createScriptedClient(turns: AgentStreamEvent[][]): {
  client: AgentClient;
  createdConfigs: AgentSessionConfig[];
} {
  const createdConfigs: AgentSessionConfig[] = [];
  const client: AgentClient = {
    provider: "claude",
    capabilities: TEST_CAPABILITIES,
    async isAvailable() {
      return true;
    },
    async listModels() {
      return [];
    },
    async createSession(config) {
      createdConfigs.push(config);
      return new ScriptedSession(turns);
    },
    async resumeSession(handle, overrides) {
      createdConfigs.push({
        provider: handle.provider,
        cwd: overrides?.cwd ?? "/tmp",
        ...overrides,
      });
      return new ScriptedSession(turns);
    },
  };
  return { client, createdConfigs };
}

function readLogEntries(logPath: string): ReplySuggestionsLogEvent[] {
  return readFileSync(logPath, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ReplySuggestionsLogEvent);
}

describe("AgentManager reply suggestions", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("injects instructions for interactive agents, strips streamed tags, and logs turn/action/outcome/feedback", async () => {
    const dir = mkdtempSync(join(tmpdir(), "paseo-reply-mgr-"));
    tempDirs.push(dir);
    const logPath = join(dir, "reply-suggestions.jsonl");

    const { client, createdConfigs } = createScriptedClient([
      [
        {
          type: "timeline",
          provider: "claude",
          item: {
            type: "assistant_message",
            text: "Which cache approach do you prefer?\n\n<paseo-",
          },
        },
        {
          type: "timeline",
          provider: "claude",
          item: {
            type: "assistant_message",
            text: 'replies>["Use in-memory TTL cache", "Use SQLite"]</paseo-replies>\n',
          },
        },
        { type: "turn_completed", provider: "claude" },
      ],
      [
        {
          type: "timeline",
          provider: "claude",
          item: { type: "assistant_message", text: "Done implementing the TTL cache." },
        },
        { type: "turn_completed", provider: "claude" },
      ],
    ]);

    const manager = new AgentManager({
      clients: { claude: client },
      providerDefinitions: { claude: { enabled: true } },
      replySuggestions: { enabled: true, logPath },
      agentStreamCoalesceWindowMs: 0,
      logger: createTestLogger(),
    });

    const agent = await manager.createAgent(
      {
        provider: "claude",
        cwd: dir,
      },
      "00000000-0000-4000-8000-000000000001",
      { workspaceId: "wks-1" },
    );

    // Interactive agent receives the reply suggestions system prompt.
    expect(createdConfigs[0]?.pluginAppendSystemPrompt).toContain(REPLY_SUGGESTIONS_SYSTEM_PROMPT);

    // Internal helper agent does NOT receive the reply suggestions system prompt.
    await manager.createAgent(
      {
        provider: "claude",
        cwd: dir,
        internal: true,
      },
      "00000000-0000-4000-8000-000000000002",
      { workspaceId: "wks-1" },
    );
    expect(createdConfigs[1]?.pluginAppendSystemPrompt ?? []).not.toContain(
      REPLY_SUGGESTIONS_SYSTEM_PROMPT,
    );

    // Turn 1: stream chunked <paseo-replies> block.
    for await (const _event of manager.streamAgent(agent.id, "Compare TTL vs SQLite")) {
      // consume turn 1
    }

    const timelineAfterTurn1 = manager.getTimeline(agent.id);
    const assistantMessages1 = timelineAfterTurn1.filter(
      (item) => item.type === "assistant_message",
    );
    expect(assistantMessages1.map((m) => m.text).join("")).toBe(
      "Which cache approach do you prefer?",
    );

    const liveAfterTurn1 = manager.getAgent(agent.id);
    expect(liveAfterTurn1?.replySuggestions?.suggestions).toEqual([
      "Use in-memory TTL cache",
      "Use SQLite",
    ]);
    const turn1Id = liveAfterTurn1!.replySuggestions!.turnId;

    // Submit feedback and select pill 0.
    await manager.submitReplySuggestionFeedback({
      agentId: agent.id,
      turnId: turn1Id,
      rating: "good",
      comment: "Clear A/B options",
    });
    await manager.recordReplySuggestionAction({
      agentId: agent.id,
      turnId: turn1Id,
      action: "selected",
      suggestionIndex: 0,
      suggestionText: "Use in-memory TTL cache",
    });

    // Turn 2: user sends exact selected reply; model stays quiet (no <paseo-replies>).
    for await (const _event of manager.streamAgent(agent.id, "Use in-memory TTL cache")) {
      // consume turn 2
    }

    const liveAfterTurn2 = manager.getAgent(agent.id);
    expect(liveAfterTurn2?.replySuggestions?.suggestions).toEqual([]);
    expect(liveAfterTurn2?.replySuggestions?.turnId).not.toBe(turn1Id);

    await manager.flushReplySuggestionsLog();
    const entries = readLogEntries(logPath);
    expect(entries.map((entry) => entry.kind)).toEqual([
      "turn_completed",
      "feedback",
      "action",
      "outcome",
      "turn_completed",
    ]);

    const turn1Log = entries[0]!;
    expect(turn1Log.kind === "turn_completed" && turn1Log.suggestions).toEqual([
      "Use in-memory TTL cache",
      "Use SQLite",
    ]);
    expect(turn1Log.kind === "turn_completed" && turn1Log.userPrompt).toBe("Compare TTL vs SQLite");

    const feedbackLog = entries[1]!;
    expect(feedbackLog.kind === "feedback" && feedbackLog.comment).toBe("Clear A/B options");
    expect(feedbackLog.kind === "feedback" && feedbackLog.rating).toBe("good");

    const outcomeLog = entries[3]!;
    expect(outcomeLog.kind === "outcome" && outcomeLog.outcome).toBe("accepted_exact");
    expect(outcomeLog.kind === "outcome" && outcomeLog.actualUserPrompt).toBe(
      "Use in-memory TTL cache",
    );

    const turn2Log = entries[4]!;
    expect(turn2Log.kind === "turn_completed" && turn2Log.suggestions).toEqual([]);
  });

  it("clears suggestions on dismiss while preserving turnId for feedback", async () => {
    const dir = mkdtempSync(join(tmpdir(), "paseo-reply-dismiss-"));
    tempDirs.push(dir);
    const logPath = join(dir, "reply-suggestions.jsonl");

    const { client } = createScriptedClient([
      [
        {
          type: "timeline",
          provider: "claude",
          item: {
            type: "assistant_message",
            text: 'Want me to commit?\n\n<paseo-replies>["Commit and push"]</paseo-replies>',
          },
        },
        { type: "turn_completed", provider: "claude" },
      ],
    ]);

    const manager = new AgentManager({
      clients: { claude: client },
      providerDefinitions: { claude: { enabled: true } },
      replySuggestions: { enabled: true, logPath },
      agentStreamCoalesceWindowMs: 0,
      logger: createTestLogger(),
    });

    const agent = await manager.createAgent(
      { provider: "claude", cwd: dir },
      "00000000-0000-4000-8000-000000000003",
      { workspaceId: "wks-1" },
    );
    for await (const _event of manager.streamAgent(agent.id, "Fix bug")) {
      // consume
    }

    const turnId = manager.getAgent(agent.id)!.replySuggestions!.turnId;
    await manager.recordReplySuggestionAction({
      agentId: agent.id,
      turnId,
      action: "dismissed",
    });

    const afterDismiss = manager.getAgent(agent.id)?.replySuggestions;
    expect(afterDismiss?.turnId).toBe(turnId);
    expect(afterDismiss?.suggestions).toEqual([]);
  });
});
