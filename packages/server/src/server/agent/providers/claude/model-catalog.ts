import type { ModelInfo } from "@anthropic-ai/claude-agent-sdk";
import type { AgentModelDefinition, AgentSelectOption } from "../../agent-sdk-types.js";

type ClaudeEffortLevel = NonNullable<ModelInfo["supportedEffortLevels"]>[number];

/** Claude Code reports `supportsThinkingOff`, but the pinned SDK's types don't declare it yet. */
type ClaudeModelInfo = ModelInfo & { supportsThinkingOff?: boolean };

const CLAUDE_EFFORT_LABELS: Record<ClaudeEffortLevel, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

export const CLAUDE_DEFAULT_THINKING_OPTION_ID = "high";
export const CLAUDE_DISABLED_THINKING_OPTION_ID = "off";
export const CLAUDE_ULTRACODE_THINKING_OPTION_ID = "ultracode";

const ONE_MILLION_SUFFIX = "[1m]";
const ONE_MILLION_TOKENS = 1_000_000;

/** Claude Code's row for its own default; it duplicates the row of the model it resolves to. */
const CLAUDE_DEFAULT_MODEL_VALUE = "default";

/**
 * The models the installed Claude Code reports through `supportedModels()`, plus the context
 * windows measured for them. Paseo keeps no model list of its own: an empty catalog (discovery
 * not run yet, or failed) means every model is unknown.
 */
export class ClaudeModelCatalog {
  /** Keyed by the full model ID. Family aliases like `opus` are stored under what they resolve to. */
  private models = new Map<string, ClaudeModelInfo>();
  private aliases = new Map<string, string>();
  private defaultModelId: string | null = null;
  /** Filled in the background by discovery, and kept across refreshes. */
  readonly contextWindows = new Map<string, number>();

  replace(infos: readonly ClaudeModelInfo[]): void {
    const models = new Map<string, ClaudeModelInfo>();
    const aliases = new Map<string, string>();
    let defaultModelId: string | null = null;
    for (const info of infos) {
      const id = info.resolvedModel ?? info.value;
      if (info.value !== id) aliases.set(info.value, id);
      if (info.value === CLAUDE_DEFAULT_MODEL_VALUE) {
        defaultModelId = id;
        continue;
      }
      if (!models.has(id)) models.set(id, info);
    }
    const defaultInfo = infos.find((info) => info.value === CLAUDE_DEFAULT_MODEL_VALUE);
    if (defaultModelId && defaultInfo && !models.has(defaultModelId)) {
      models.set(defaultModelId, {
        ...defaultInfo,
        displayName: formatClaudeModelLabel(defaultModelId),
      });
    }
    this.models = models;
    this.aliases = aliases;
    this.defaultModelId = defaultModelId;
  }

  list(): AgentModelDefinition[] {
    return Array.from(this.models, ([id, info]) => {
      const definition: AgentModelDefinition = { provider: "claude", id, label: info.displayName };
      if (id === this.defaultModelId) definition.isDefault = true;
      const contextWindowMaxTokens = this.contextWindows.get(id);
      if (contextWindowMaxTokens !== undefined) {
        definition.contextWindowMaxTokens = contextWindowMaxTokens;
      }
      const thinkingOptions = buildThinkingOptions(info);
      if (thinkingOptions) {
        definition.thinkingOptions = thinkingOptions;
        const defaultOption = thinkingOptions.find((option) => option.isDefault);
        if (defaultOption) definition.defaultThinkingOptionId = defaultOption.id;
      }
      return definition;
    });
  }

  find(modelId: string | null | undefined): AgentModelDefinition | undefined {
    const id = this.match(modelId, { allowPrefix: false });
    return id ? this.list().find((model) => model.id === id) : undefined;
  }

  /**
   * Map a runtime model string to a catalog ID: an exact ID, a family alias, the same ID with a
   * `[1m]` suffix, or a string that embeds a catalog ID (dated or gateway-prefixed). Returns null
   * for a model the catalog does not know, or for no model.
   */
  resolveId(value: string | null | undefined): string | null {
    return this.match(value, { allowPrefix: true });
  }

  /**
   * Gateway-prefixed IDs are left out of capability checks: a model reached through OpenRouter
   * or Bedrock doesn't get Anthropic-only features like fast mode.
   */
  private match(value: string | null | undefined, { allowPrefix }: { allowPrefix: boolean }) {
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (!trimmed) return null;
    if (this.models.has(trimmed)) return trimmed;
    const alias = this.aliases.get(trimmed);
    if (alias && this.models.has(alias)) return alias;
    const withoutSuffix = trimmed.toLowerCase().endsWith(ONE_MILLION_SUFFIX)
      ? trimmed.slice(0, -ONE_MILLION_SUFFIX.length)
      : trimmed;
    if (this.models.has(withoutSuffix)) return withoutSuffix;
    const suffixedAlias = this.aliases.get(withoutSuffix);
    if (suffixedAlias && this.models.has(suffixedAlias)) return suffixedAlias;
    // Claude Code lists some models only under a dated ID, like `claude-haiku-4-5-20251001`.
    for (const id of this.models.keys()) {
      if (id.startsWith(`${withoutSuffix}-`) && /^-\d{8}$/.test(id.slice(withoutSuffix.length))) {
        return id;
      }
    }
    let longest: string | null = null;
    for (const id of this.models.keys()) {
      const index = withoutSuffix.indexOf(id);
      if (index === -1 || (index > 0 && !allowPrefix)) continue;
      if (longest && id.length <= longest.length) continue;
      // `claude-opus-5` must not claim `claude-opus-5-6`, but may claim a dated `-20260101`.
      if (/^-\d{1,2}(?!\d)/.test(withoutSuffix.slice(index + id.length))) continue;
      longest = id;
    }
    return longest;
  }

  contextWindowMaxTokens(modelId: string | null | undefined): number | undefined {
    if (modelId?.trim().toLowerCase().endsWith(ONE_MILLION_SUFFIX)) return ONE_MILLION_TOKENS;
    const id = this.resolveId(modelId);
    return id ? this.contextWindows.get(id) : undefined;
  }

  supportsFastMode(modelId: string | null | undefined): boolean {
    return this.info(modelId)?.supportsFastMode === true;
  }

  /**
   * Whether thinking can be turned off for the model, and the option to fall back to when it
   * can't. `supported` is undefined for a model the catalog doesn't know, so Claude Code decides.
   */
  resolveDisabledThinking(modelId: string | null | undefined): {
    supported: boolean | undefined;
    fallbackThinkingOptionId: string | undefined;
  } {
    const info = this.info(modelId);
    if (!info) return { supported: undefined, fallbackThinkingOptionId: undefined };
    return {
      supported: info.supportsThinkingOff === true,
      fallbackThinkingOptionId: buildThinkingOptions(info)?.find((option) => option.isDefault)?.id,
    };
  }

  private info(modelId: string | null | undefined): ClaudeModelInfo | undefined {
    const id = this.match(modelId, { allowPrefix: false });
    return id ? this.models.get(id) : undefined;
  }
}

function buildThinkingOptions(info: ClaudeModelInfo): AgentSelectOption[] | undefined {
  const effortLevels = info.supportsEffort === false ? undefined : info.supportedEffortLevels;
  if (!effortLevels?.length) return undefined;
  const options: AgentSelectOption[] = [
    ...(info.supportsThinkingOff ? [{ id: CLAUDE_DISABLED_THINKING_OPTION_ID, label: "Off" }] : []),
    ...effortLevels.map(effortOption),
  ];
  if (effortLevels.includes("xhigh")) {
    options.push({ id: CLAUDE_ULTRACODE_THINKING_OPTION_ID, label: "Ultra Code" });
  }
  return options;
}

function effortOption(id: ClaudeEffortLevel): AgentSelectOption {
  const option: AgentSelectOption = { id, label: CLAUDE_EFFORT_LABELS[id] };
  if (id === CLAUDE_DEFAULT_THINKING_OPTION_ID) option.isDefault = true;
  return option;
}

/** Thinking options for a configured model Claude Code doesn't report. */
export function getClaudeCustomModelThinkingOptions(): AgentSelectOption[] {
  return (["low", "medium", "high", "max"] as const).map(effortOption);
}

/**
 * A display label for a model ID seen outside the catalog, such as a subagent's model:
 * `claude-fable-5-2` reads as "Fable 5.2" and `claude-opus-4-8[1m]` as "Opus 4.8 1M". Anything that isn't a Claude ID is returned as is.
 */
export function formatClaudeModelLabel(modelId: string): string {
  const match = modelId.match(/claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/i);
  if (!match) return modelId;
  const family = match[1].charAt(0).toUpperCase() + match[1].slice(1).toLowerCase();
  const version = match[3] ? `${match[2]}.${match[3]}` : match[2];
  const context = modelId.toLowerCase().endsWith(ONE_MILLION_SUFFIX) ? " 1M" : "";
  return `${family} ${version}${context}`;
}

export function parseClaudeCodeVersion(value: string): [number, number, number] | null {
  const match =
    value.match(/\b(\d+)\.(\d+)\.(\d+)\s+\(Claude Code\)/i) ??
    value.match(/\b(\d+)\.(\d+)\.(\d+)\b/);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}
