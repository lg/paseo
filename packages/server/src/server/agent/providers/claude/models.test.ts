import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { ModelInfo } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createTestLogger } from "../../../../test-utils/test-logger.js";
import { ClaudeAgentClient } from "./agent.js";
import {
  ClaudeModelCatalog,
  formatClaudeModelLabel,
  parseClaudeCodeVersion,
} from "./model-catalog.js";
import {
  CLAUDE_CODE_CONTEXT_WINDOWS,
  CLAUDE_CODE_MODELS,
  discoverTestClaudeModels,
} from "./model-catalog.fixture.js";
import { discoverClaudeModels } from "./model-discovery.js";

function createCatalog({ measured = false } = {}): ClaudeModelCatalog {
  const catalog = new ClaudeModelCatalog();
  catalog.replace(CLAUDE_CODE_MODELS);
  if (measured) {
    for (const [id, tokens] of Object.entries(CLAUDE_CODE_CONTEXT_WINDOWS)) {
      catalog.contextWindows.set(id, tokens);
    }
  }
  return catalog;
}

describe("ClaudeModelCatalog", () => {
  it("lists each model Claude Code reports once, under its full ID", () => {
    expect(
      createCatalog()
        .list()
        .map((model) => [model.id, model.label]),
    ).toEqual([
      ["claude-opus-5-5", "Opus 5.5"],
      ["claude-fable-5-2", "Fable 5.2"],
      ["claude-sonnet-5-5", "Sonnet 5.5"],
      ["claude-haiku-5-5", "Haiku 5.5"],
      ["claude-fable-5-1", "Fable 5.1"],
      ["claude-haiku-4-5-20251001", "Haiku 4.5"],
      ["claude-sonnet-5", "Sonnet 5"],
      ["claude-opus-5", "Opus 5"],
      ["claude-fable-5", "Fable 5"],
      ["claude-opus-4-8", "Opus 4.8"],
      ["claude-opus-4-7", "Opus 4.7"],
      ["claude-opus-4-6", "Opus 4.6"],
      ["claude-sonnet-4-6", "Sonnet 4.6"],
    ]);
  });

  it("marks the model Claude Code's default row resolves to as the default", () => {
    expect(
      createCatalog()
        .list()
        .filter((model) => model.isDefault)
        .map((model) => model.id),
    ).toEqual(["claude-opus-5-5"]);
  });

  it("is empty until discovery reports models", () => {
    const catalog = new ClaudeModelCatalog();
    expect(catalog.list()).toEqual([]);
    expect(catalog.supportsFastMode("claude-opus-5-5")).toBe(false);
    expect(catalog.resolveDisabledThinking("claude-opus-5-5").supported).toBeUndefined();
  });

  it("builds thinking options from each model's reported capabilities", () => {
    const catalog = createCatalog();
    const thinkingIds = (id: string) =>
      catalog.find(id)?.thinkingOptions?.map((option) => option.id);
    expect(thinkingIds("claude-fable-5-2")).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
      "ultracode",
    ]);
    expect(thinkingIds("claude-opus-5")).toEqual([
      "off",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
      "ultracode",
    ]);
    expect(thinkingIds("claude-opus-4-6")).toEqual(["off", "low", "medium", "high", "max"]);
    expect(catalog.find("claude-haiku-4-5-20251001")?.thinkingOptions).toBeUndefined();
    expect(catalog.find("claude-fable-5-2")?.defaultThinkingOptionId).toBe("high");
  });

  it("reads fast mode and disabled thinking from the reported model", () => {
    const catalog = createCatalog();
    expect(catalog.supportsFastMode("claude-opus-5-5")).toBe(true);
    expect(catalog.supportsFastMode("claude-fable-5-2")).toBe(false);
    expect(catalog.supportsFastMode(undefined)).toBe(false);
    expect(catalog.resolveDisabledThinking("claude-opus-4-8")).toEqual({
      supported: true,
      fallbackThinkingOptionId: "high",
    });
    expect(catalog.resolveDisabledThinking("claude-fable-5-2")).toEqual({
      supported: false,
      fallbackThinkingOptionId: "high",
    });
    expect(catalog.resolveDisabledThinking("glm-5.1").supported).toBeUndefined();
  });

  it.each([
    ["claude-fable-5-2", "claude-fable-5-2"],
    ["opus", "claude-opus-5-5"],
    ["opus[1m]", "claude-opus-5-5"],
    ["claude-opus-4-8[1m]", "claude-opus-4-8"],
    ["claude-opus-4-8-20260101", "claude-opus-4-8"],
    ["us.anthropic.claude-opus-4-8-v1:0", "claude-opus-4-8"],
    ["claude-opus-5-5", "claude-opus-5-5"],
    ["claude-haiku-4-5", "claude-haiku-4-5-20251001"],
    ["claude-opus-5-6", null],
    ["glm-5.1", null],
    [undefined, null],
  ])("resolves %s to %s", (value, expected) => {
    expect(createCatalog().resolveId(value)).toBe(expected);
  });

  it("reports measured context windows, and 1M for any [1m] model", () => {
    const catalog = createCatalog();
    catalog.contextWindows.set("claude-sonnet-4-6", 200_000);
    expect(catalog.contextWindowMaxTokens("claude-sonnet-4-6")).toBe(200_000);
    expect(catalog.contextWindowMaxTokens("claude-sonnet-4-6[1m]")).toBe(1_000_000);
    expect(catalog.contextWindowMaxTokens(" glm-5.2[1M] ")).toBe(1_000_000);
    expect(catalog.contextWindowMaxTokens("claude-opus-4-8")).toBeUndefined();
    expect(catalog.contextWindowMaxTokens("glm-5.2")).toBeUndefined();
    expect(catalog.contextWindowMaxTokens(undefined)).toBeUndefined();
    expect(catalog.find("claude-sonnet-4-6")?.contextWindowMaxTokens).toBe(200_000);
  });
});

describe("formatClaudeModelLabel", () => {
  it.each([
    ["claude-fable-5-2", "Fable 5.2"],
    ["claude-opus-5", "Opus 5"],
    ["claude-haiku-4-5-20251001", "Haiku 4.5"],
    ["us.anthropic.claude-sonnet-4-6[1m]", "Sonnet 4.6 1M"],
    ["glm-5.1", "glm-5.1"],
  ])("formats %s as %s", (id, expected) => {
    expect(formatClaudeModelLabel(id)).toBe(expected);
  });
});

describe("parseClaudeCodeVersion", () => {
  it("prefers the Claude Code version over a wrapper banner", () => {
    expect(parseClaudeCodeVersion("cux 0.4.1\n2.1.293 (Claude Code)")).toEqual([2, 1, 293]);
  });
});

const createdClaudeConfigDirs: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(
    createdClaudeConfigDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
  createdClaudeConfigDirs.length = 0;
});

async function createClaudeConfigDir(settings: unknown): Promise<string> {
  const configDir = await fs.mkdtemp(path.join(os.tmpdir(), "paseo-claude-models-"));
  createdClaudeConfigDirs.push(configDir);
  await fs.writeFile(path.join(configDir, "settings.json"), JSON.stringify(settings, null, 2));
  return configDir;
}

async function fetchModels(
  configDir: string,
  discoverModels: () => Promise<ModelInfo[]> = discoverTestClaudeModels,
) {
  const client = new ClaudeAgentClient({
    logger: createTestLogger(),
    runtimeSettings: { env: { CLAUDE_CONFIG_DIR: configDir } },
    discoverModels,
  });
  const { models } = await client.fetchCatalog({ scope: "workspace", cwd: configDir, force: true });
  return { client, models };
}

describe("ClaudeAgentClient.fetchCatalog", () => {
  it("returns exactly the models Claude Code reports", async () => {
    const { models } = await fetchModels(await createClaudeConfigDir({}));
    expect(models).toEqual(createCatalog({ measured: true }).list());
  });

  it("keeps the last model list when a refresh fails, and recovers on the next", async () => {
    const configDir = await createClaudeConfigDir({});
    let result: "models" | "fail" | "other" = "fail";
    const client = new ClaudeAgentClient({
      logger: createTestLogger(),
      runtimeSettings: { env: { CLAUDE_CONFIG_DIR: configDir } },
      discoverModels: async () => {
        if (result === "fail") throw new Error("discovery unavailable");
        return result === "models" ? CLAUDE_CODE_MODELS : CLAUDE_CODE_MODELS.slice(0, 3);
      },
    });
    const options = { scope: "workspace" as const, cwd: configDir, force: true };
    expect((await client.fetchCatalog(options)).models).toEqual([]);
    result = "models";
    expect((await client.fetchCatalog(options)).models).toHaveLength(13);
    result = "fail";
    expect((await client.fetchCatalog(options)).models).toHaveLength(13);
    result = "other";
    expect((await client.fetchCatalog(options)).models.map((model) => model.id)).toEqual([
      "claude-opus-5-5",
      "claude-fable-5-2",
    ]);
  });

  it("appends models named in Claude settings.json that Claude Code doesn't report", async () => {
    const configDir = await createClaudeConfigDir({
      model: "opus[1m]",
      env: {
        ANTHROPIC_MODEL: "openrouter/anthropic/claude-sonnet-4.5",
        ANTHROPIC_SMALL_FAST_MODEL: "ollama/qwen3-coder",
        ANTHROPIC_DEFAULT_FABLE_MODEL: "claude-fable-5-2",
        ANTHROPIC_DEFAULT_SONNET_MODEL: "glm-5.1",
      },
    });
    const { models } = await fetchModels(configDir);
    const appended = models.slice(createCatalog().list().length);
    expect(appended).toEqual([
      {
        provider: "claude",
        id: "opus[1m]",
        label: "opus[1m]",
        description: "From Claude settings.json model",
        thinkingOptions: createCatalog().find("opus")?.thinkingOptions,
        defaultThinkingOptionId: "high",
      },
      {
        provider: "claude",
        id: "openrouter/anthropic/claude-sonnet-4.5",
        label: "openrouter/anthropic/claude-sonnet-4.5",
        description: "From Claude settings.json env.ANTHROPIC_MODEL",
      },
      {
        provider: "claude",
        id: "ollama/qwen3-coder",
        label: "ollama/qwen3-coder",
        description: "From Claude settings.json env.ANTHROPIC_SMALL_FAST_MODEL",
      },
      {
        provider: "claude",
        id: "glm-5.1",
        label: "glm-5.1",
        description: "From Claude settings.json env.ANTHROPIC_DEFAULT_SONNET_MODEL",
      },
    ]);
  });

  it("reads settings.json from the provider's own CLAUDE_CONFIG_DIR", async () => {
    vi.stubEnv("CLAUDE_CONFIG_DIR", await createClaudeConfigDir({}));
    const { models } = await fetchModels(await createClaudeConfigDir({ model: "glm-5.1" }));
    expect(models.map((model) => model.id)).toContain("glm-5.1");
  });

  it("ignores malformed settings.json and unexpected settings shapes", async () => {
    const malformedDir = await createClaudeConfigDir({});
    await fs.writeFile(path.join(malformedDir, "settings.json"), "{ nope");
    const shapesDir = await createClaudeConfigDir({
      model: " ",
      env: { ANTHROPIC_MODEL: "", ANTHROPIC_DEFAULT_OPUS_MODEL: 42 },
    });
    for (const configDir of [malformedDir, shapesDir]) {
      expect((await fetchModels(configDir)).models).toEqual(
        createCatalog({ measured: true }).list(),
      );
    }
  });

  it("gives sessions the context windows discovery measures", async () => {
    const configDir = await createClaudeConfigDir({});
    const { models } = await fetchModels(configDir, async () => CLAUDE_CODE_MODELS);
    expect(models.every((model) => model.contextWindowMaxTokens === undefined)).toBe(true);
    const client = new ClaudeAgentClient({
      logger: createTestLogger(),
      runtimeSettings: { env: { CLAUDE_CONFIG_DIR: configDir } },
      discoverModels: async (options) => {
        options.contextWindows?.set("claude-sonnet-4-6", 200_000);
        return CLAUDE_CODE_MODELS;
      },
    });
    const refreshed = await client.fetchCatalog({
      scope: "workspace",
      cwd: configDir,
      force: true,
    });
    expect(refreshed.models.find((model) => model.id === "claude-sonnet-4-6")).toMatchObject({
      contextWindowMaxTokens: 200_000,
    });
  });
});

describe("Claude model discovery process", () => {
  it("does not send a prompt or persist a session and closes after discovery", async () => {
    let closed = false;
    let promptEnded: Promise<IteratorResult<unknown>> | undefined;
    const models = await discoverClaudeModels(
      { resolveBinary: async () => "/claude", env: { CLAUDE_CONFIG_DIR: "/provider-config" } },
      (input) => {
        expect(input.options).toMatchObject({
          pathToClaudeCodeExecutable: "/claude",
          env: { CLAUDE_CONFIG_DIR: "/provider-config" },
          persistSession: false,
          tools: [],
          mcpServers: {},
          strictMcpConfig: true,
          settingSources: ["user"],
          settings: { disableAllHooks: true },
        });
        if (typeof input.prompt === "string") throw new Error("unexpected inference prompt");
        promptEnded = input.prompt[Symbol.asyncIterator]().next();
        return {
          supportedModels: async () => CLAUDE_CODE_MODELS,
          setModel: async () => {},
          getContextUsage: async () => {
            throw new Error("unexpected context probe");
          },
          close: () => {
            closed = true;
          },
        };
      },
    );
    expect(models).toEqual(CLAUDE_CODE_MODELS);
    expect(closed).toBe(true);
    await expect(promptEnded).resolves.toEqual({ done: true, value: undefined });
  });

  it("returns the list first, then measures unmeasured models before closing", async () => {
    const contextWindows = new Map([["claude-opus-5-5", 1_000_000]]);
    const measured: string[] = [];
    let currentModel = "";
    let closed: () => void = () => {};
    const closedPromise = new Promise<void>((resolve) => {
      closed = resolve;
    });
    const models = await discoverClaudeModels(
      { resolveBinary: async () => "/claude", env: {}, contextWindows },
      () => ({
        supportedModels: async () => CLAUDE_CODE_MODELS.slice(0, 3),
        setModel: async (model) => {
          currentModel = model ?? "";
        },
        getContextUsage: async () => {
          measured.push(currentModel);
          return { maxTokens: currentModel === "claude-fable-5-2" ? 1_000_000 : 0 } as never;
        },
        close: () => closed(),
      }),
    );
    expect(models).toHaveLength(3);
    await closedPromise;
    expect(measured).toEqual(["claude-fable-5-2"]);
    expect(Object.fromEntries(contextWindows)).toEqual({
      "claude-opus-5-5": 1_000_000,
      "claude-fable-5-2": 1_000_000,
    });
  });

  it("times out and closes an unresponsive discovery process", async () => {
    let closed = false;
    await expect(
      discoverClaudeModels({ resolveBinary: async () => "/claude", env: {} }, () => ({
        supportedModels: () => new Promise(() => {}),
        setModel: async () => {},
        getContextUsage: () => new Promise(() => {}),
        close: () => {
          closed = true;
        },
      })),
    ).rejects.toThrow("Claude model discovery timed out");
    expect(closed).toBe(true);
  }, 10_000);

  it("closes a stalled probe when its refresh is canceled", async () => {
    const controller = new AbortController();
    const failure = new Error("refresh canceled");
    let closed = false;
    const result = discoverClaudeModels(
      { resolveBinary: async () => "/claude", env: {}, signal: controller.signal },
      () => ({
        supportedModels: () => {
          controller.abort(failure);
          return new Promise(() => {});
        },
        setModel: async () => {},
        getContextUsage: () => new Promise(() => {}),
        close: () => {
          closed = true;
        },
      }),
    );
    await expect(result).rejects.toBe(failure);
    expect(closed).toBe(true);
  });
});
