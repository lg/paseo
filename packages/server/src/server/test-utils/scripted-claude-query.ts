import type { Query } from "@anthropic-ai/claude-agent-sdk";

import type { ClaudeOptions, ClaudeQueryFactory } from "../agent/providers/claude/query.js";

/** One frame of the Claude Code stream, as the SDK would hand it to `ClaudeAgentClient`. */
export type ClaudeFrame = Record<string, unknown>;

export const SCRIPTED_CLAUDE_SESSION_ID = "scripted-claude-session";

export interface ScriptedClaude {
  queryFactory: ClaudeQueryFactory;
  /** Sends frames on the live query, the way Claude Code speaks up between or during turns. */
  emit: (...frames: ClaudeFrame[]) => void;
  /** Text of every prompt that reached Claude, in order. */
  prompts: string[];
  /** Message ids `rewindFiles` was asked to rewind to. */
  rewoundTo: string[];
  /** Permission modes set on a live query, in order. */
  permissionModes: string[];
  /** Flag settings applied to a live query, in order. */
  flagSettings: Record<string, unknown>[];
  /** Options each query was started with. A restart mid-turn would kill a running command. */
  queries: ClaudeOptions[];
}

/** Frames to answer a prompt with. A turn the test wants to hold open leaves out its result. */
export type ScriptedClaudeReply = (prompt: string) => ClaudeFrame[];

/**
 * Stands in for the Claude Agent SDK's `query()`, so the real `ClaudeAgentClient` runs with no
 * Claude binary and no model. Each prompt is answered with the frames `reply` returns, and the
 * test can push more frames at any time through `emit`.
 */
export function createScriptedClaude(reply: ScriptedClaudeReply): ScriptedClaude {
  const prompts: string[] = [];
  const rewoundTo: string[] = [];
  const permissionModes: string[] = [];
  const flagSettings: Record<string, unknown>[] = [];
  const queries: ClaudeOptions[] = [];
  let live: FrameQueue | null = null;

  const queryFactory: ClaudeQueryFactory = ({ prompt, options }) => {
    const output = createFrameQueue();
    live = output;
    queries.push(options);

    void (async () => {
      if (typeof prompt === "string") return;
      for await (const message of prompt) {
        const text = readPromptText(message.message.content);
        prompts.push(text);
        for (const frame of reply(text)) output.push(frame);
      }
    })();

    const query = {
      next: () => output.next(),
      return: async () => {
        output.end();
        return { done: true, value: undefined };
      },
      close: () => output.end(),
      interrupt: async () => undefined,
      setPermissionMode: async (mode: string) => {
        permissionModes.push(mode);
      },
      setModel: async () => undefined,
      applyFlagSettings: async (settings: Record<string, unknown>) => {
        flagSettings.push(settings);
      },
      getContextUsage: async () => undefined,
      supportedModels: async () => [],
      supportedCommands: async () => [],
      rewindFiles: async (messageId: string) => {
        rewoundTo.push(messageId);
        return { canRewind: true };
      },
      [Symbol.asyncIterator]() {
        return this;
      },
    };
    // The session only calls the handful of Query methods above.
    return query as unknown as Query;
  };

  return {
    queryFactory,
    emit: (...frames) => {
      if (!live) throw new Error("No Claude query has been started yet");
      for (const frame of frames) live.push(frame);
    },
    prompts,
    rewoundTo,
    permissionModes,
    flagSettings,
    queries,
  };
}

/** Claude opening a turn of its own. Every main-session turn starts with one. */
export function claudeTurnInit(model = "claude-sonnet-4-6"): ClaudeFrame {
  return {
    type: "system",
    subtype: "init",
    session_id: SCRIPTED_CLAUDE_SESSION_ID,
    permissionMode: "default",
    model,
  };
}

export function claudeSuccessResult(): ClaudeFrame {
  return {
    type: "result",
    subtype: "success",
    is_error: false,
    usage: { input_tokens: 1, cache_read_input_tokens: 0, output_tokens: 1 },
    total_cost_usd: 0,
    session_id: SCRIPTED_CLAUDE_SESSION_ID,
  };
}

let assistantMessageCounter = 0;

/** An assistant message. `parentToolUseId` marks it as a subagent's, as Claude Code does. */
export function claudeAssistant(content: ClaudeFrame[], parentToolUseId?: string): ClaudeFrame {
  assistantMessageCounter += 1;
  return {
    type: "assistant",
    uuid: `scripted-assistant-uuid-${assistantMessageCounter}`,
    session_id: SCRIPTED_CLAUDE_SESSION_ID,
    ...(parentToolUseId ? { parent_tool_use_id: parentToolUseId } : {}),
    message: {
      id: `scripted-assistant-${assistantMessageCounter}`,
      role: "assistant",
      model: "claude-sonnet-4-6",
      content,
    },
  };
}

export function claudeText(text: string): ClaudeFrame {
  return { type: "text", text };
}

export function claudeToolUse(id: string, name: string, input: ClaudeFrame): ClaudeFrame {
  return { type: "tool_use", id, name, input };
}

export function claudeToolResult(
  toolUseId: string,
  content: string,
  parentToolUseId?: string,
): ClaudeFrame {
  return {
    type: "user",
    session_id: SCRIPTED_CLAUDE_SESSION_ID,
    ...(parentToolUseId ? { parent_tool_use_id: parentToolUseId } : {}),
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: toolUseId, content }],
    },
  };
}

interface FrameQueue {
  push: (frame: ClaudeFrame) => void;
  next: () => Promise<IteratorResult<ClaudeFrame, undefined>>;
  end: () => void;
}

function createFrameQueue(): FrameQueue {
  const frames: ClaudeFrame[] = [];
  const readers: Array<(result: IteratorResult<ClaudeFrame, undefined>) => void> = [];
  let ended = false;

  return {
    push(frame) {
      if (ended) return;
      const reader = readers.shift();
      if (reader) reader({ done: false, value: frame });
      else frames.push(frame);
    },
    async next() {
      const value = frames.shift();
      if (value) return { done: false, value };
      if (ended) return { done: true, value: undefined };
      return new Promise((resolve) => {
        readers.push(resolve);
      });
    },
    end() {
      ended = true;
      for (const reader of readers.splice(0)) reader({ done: true, value: undefined });
    },
  };
}

function readPromptText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block: unknown) =>
      typeof block === "object" && block !== null && "text" in block ? String(block.text) : "",
    )
    .join("");
}
