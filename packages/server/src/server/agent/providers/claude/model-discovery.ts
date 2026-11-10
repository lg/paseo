import type { ChildProcess } from "node:child_process";
import os from "node:os";
import type { ModelInfo, Query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { raceProviderRefreshAbort } from "../../provider-refresh-deadline.js";
import type { ProviderRuntimeSettings } from "../../provider-launch-config.js";
import { terminateWithTreeKill } from "../../../../utils/tree-kill.js";
import {
  claudeQuery,
  type ClaudeQueryContext,
  type ClaudeQueryFactory,
  type ClaudeQueryInput,
} from "./query.js";

const LIST_TIMEOUT_MS = 5_000;
// Measuring takes 0.2-1.5s per model, so a full catalog needs ~15s on first refresh.
const CONTEXT_WINDOW_TIMEOUT_MS = 60_000;

interface ClaudeModelDiscoveryOptions {
  resolveBinary: () => Promise<string>;
  runtimeSettings?: ProviderRuntimeSettings;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  queryFactory?: ClaudeQueryFactory;
  /**
   * Context windows by model ID. When given, discovery returns the model list first and then
   * fills in the models missing from this map, in the background, on the same process.
   */
  contextWindows?: Map<string, number>;
}

type DiscoveryQuery = Pick<Query, "supportedModels" | "setModel" | "getContextUsage" | "close">;

type OpenDiscoveryQuery = (input: ClaudeQueryInput, context: ClaudeQueryContext) => DiscoveryQuery;

// This process never receives a prompt and must not persist a session or launch user MCP
// servers/hooks. `getContextUsage()` reports a model's window without running a turn.
export async function discoverClaudeModels(
  options: ClaudeModelDiscoveryOptions,
  openQuery: OpenDiscoveryQuery = claudeQuery,
): Promise<ModelInfo[]> {
  const controller = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([options.signal, controller.signal])
    : controller.signal;
  const listTimer = setTimeout(
    () => controller.abort(new Error("Claude model discovery timed out")),
    LIST_TIMEOUT_MS,
  );
  let endInput!: () => void;
  const ended = new Promise<void>((resolve) => {
    endInput = resolve;
  });
  const input: AsyncIterable<SDKUserMessage> = {
    [Symbol.asyncIterator]() {
      return {
        next: async () => {
          await ended;
          return { done: true, value: undefined };
        },
      };
    },
  };
  let query: DiscoveryQuery | undefined;
  let child: ChildProcess | undefined;
  async function close(): Promise<void> {
    endInput();
    try {
      query?.close();
    } finally {
      if (child) {
        await terminateWithTreeKill(child, { gracefulTimeoutMs: 200, forceTimeoutMs: 200 });
      }
    }
  }
  let closeLater = false;
  try {
    signal.throwIfAborted();
    const binary = await raceProviderRefreshAbort(signal, options.resolveBinary());
    query = openQuery(
      {
        prompt: input,
        options: {
          pathToClaudeCodeExecutable: binary,
          cwd: os.homedir(),
          env: options.env,
          persistSession: false,
          tools: [],
          mcpServers: {},
          strictMcpConfig: true,
          settingSources: ["user"],
          settings: { disableAllHooks: true },
          abortController: controller,
        },
      },
      {
        runtimeSettings: options.runtimeSettings,
        queryFactory: options.queryFactory,
        onChildProcess: (process) => {
          child = process;
        },
      },
    );
    const models = await raceProviderRefreshAbort(signal, query.supportedModels());
    clearTimeout(listTimer);
    const unmeasured = options.contextWindows
      ? unmeasuredModelIds(models, options.contextWindows)
      : [];
    if (options.contextWindows && unmeasured.length > 0) {
      closeLater = true;
      void measureContextWindows(query, unmeasured, options.contextWindows, controller).finally(
        close,
      );
    }
    return models;
  } finally {
    clearTimeout(listTimer);
    if (!closeLater) await close();
  }
}

function unmeasuredModelIds(models: readonly ModelInfo[], measured: Map<string, number>): string[] {
  const ids = new Set(models.map((model) => model.resolvedModel ?? model.value));
  return Array.from(ids).filter((id) => !measured.has(id));
}

// The refresh that started discovery has already returned, so only this deadline stops it.
async function measureContextWindows(
  query: DiscoveryQuery,
  modelIds: readonly string[],
  contextWindows: Map<string, number>,
  controller: AbortController,
): Promise<void> {
  const timer = setTimeout(
    () => controller.abort(new Error("Claude context window discovery timed out")),
    CONTEXT_WINDOW_TIMEOUT_MS,
  );
  try {
    for (const modelId of modelIds) {
      await raceProviderRefreshAbort(controller.signal, query.setModel(modelId));
      const usage = await raceProviderRefreshAbort(controller.signal, query.getContextUsage());
      if (usage.maxTokens > 0) contextWindows.set(modelId, usage.maxTokens);
    }
  } catch {
    // Models left unmeasured are retried on the next refresh.
  } finally {
    clearTimeout(timer);
  }
}
