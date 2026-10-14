// Anthropic API list prices in USD per million tokens, from
// https://platform.claude.com/docs/en/about-claude/pricing (checked 2026-10-13).
// Cache writes are 1.25x input for the 5-minute TTL and 2x for the 1-hour TTL on every model.
// Cache reads vary by model, so they are listed explicitly.
// The daemon prices turns with this table and the app shows the same rates beside the cost.

interface ClaudeTokenPrice {
  input: number;
  output: number;
  cacheRead: number;
}

interface ClaudeModelPrice extends ClaudeTokenPrice {
  label: string;
  fast?: { input: number; output: number };
  /** Prompts over `threshold` tokens (input + cache reads + cache writes) bill at `price`. */
  longPrompt?: { threshold: number; price: ClaudeTokenPrice };
}

const CLAUDE_MODEL_PRICES: Record<string, ClaudeModelPrice> = {
  "fable-5-1": { label: "Fable 5.1", input: 10, output: 50, cacheRead: 0.25 },
  "mythos-5-1": { label: "Mythos 5.1", input: 10, output: 50, cacheRead: 0.25 },
  "fable-5": { label: "Fable 5", input: 10, output: 50, cacheRead: 1 },
  "mythos-5": { label: "Mythos 5", input: 10, output: 50, cacheRead: 1 },
  "opus-5-5": {
    label: "Opus 5.5",
    input: 4,
    output: 20,
    cacheRead: 0.2,
    fast: { input: 8, output: 40 },
  },
  "opus-5": {
    label: "Opus 5",
    input: 5,
    output: 25,
    cacheRead: 0.5,
    fast: { input: 10, output: 50 },
  },
  "opus-4-8": {
    label: "Opus 4.8",
    input: 5,
    output: 25,
    cacheRead: 0.5,
    fast: { input: 10, output: 50 },
  },
  "opus-4-7": { label: "Opus 4.7", input: 5, output: 25, cacheRead: 0.5 },
  "opus-4-6": { label: "Opus 4.6", input: 5, output: 25, cacheRead: 0.5 },
  "opus-4-5": { label: "Opus 4.5", input: 5, output: 25, cacheRead: 0.5 },
  "opus-4-1": { label: "Opus 4.1", input: 15, output: 75, cacheRead: 1.5 },
  "opus-4": { label: "Opus 4", input: 15, output: 75, cacheRead: 1.5 },
  "sonnet-5-5": { label: "Sonnet 5.5", input: 2, output: 10, cacheRead: 0.1 },
  "sonnet-5": { label: "Sonnet 5", input: 2, output: 10, cacheRead: 0.2 },
  "sonnet-4-6": { label: "Sonnet 4.6", input: 3, output: 15, cacheRead: 0.3 },
  "sonnet-4-5": { label: "Sonnet 4.5", input: 3, output: 15, cacheRead: 0.3 },
  "sonnet-4": { label: "Sonnet 4", input: 3, output: 15, cacheRead: 0.3 },
  "haiku-5-5": {
    label: "Haiku 5.5",
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    longPrompt: { threshold: 100_000, price: { input: 0.5, output: 2.5, cacheRead: 0.05 } },
  },
  "haiku-4-5": { label: "Haiku 4.5", input: 1, output: 5, cacheRead: 0.1 },
  "3-5-haiku": { label: "Haiku 3.5", input: 0.8, output: 4, cacheRead: 0.08 },
};

export interface ClaudeRequestTokens {
  inputTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
}

export interface ClaudeModelRates {
  label: string;
  /** Standard input and output prices per million tokens. */
  input: number;
  output: number;
  /** Fast mode input and output prices, for models that offer fast mode. */
  fast?: { input: number; output: number };
}

/**
 * Reduces a model id to its pricing key: `claude-opus-4-6[1m]`, `claude-sonnet-4-5-20250929`
 * and `us.anthropic.claude-opus-4-6-v1:0` become `opus-4-6` and `sonnet-4-5`.
 */
function toPricingKey(model: string): string | null {
  const match = model
    .trim()
    .toLowerCase()
    .match(/claude-([a-z0-9-]+)/);
  if (!match?.[1]) {
    return null;
  }
  return match[1].replace(/-v\d+(?::\d+)?$/, "").replace(/-\d{8}$/, "");
}

function findModelPrice(model: string): ClaudeModelPrice | undefined {
  const key = toPricingKey(model);
  return key ? CLAUDE_MODEL_PRICES[key] : undefined;
}

/** Headline per-million-token rates for a model, or undefined when it has no known price. */
export function getClaudeModelRates(model: string): ClaudeModelRates | undefined {
  const price = findModelPrice(model);
  if (!price) {
    return undefined;
  }
  return {
    label: price.label,
    input: price.input,
    output: price.output,
    ...(price.fast ? { fast: price.fast } : {}),
  };
}

function resolveTokenPrice(
  price: ClaudeModelPrice,
  tokens: ClaudeRequestTokens,
  fast: boolean,
): ClaudeTokenPrice {
  if (fast && price.fast) {
    const cacheReadRatio = price.cacheRead / price.input;
    return {
      input: price.fast.input,
      output: price.fast.output,
      cacheRead: price.fast.input * cacheReadRatio,
    };
  }
  if (price.longPrompt) {
    const promptTokens =
      tokens.inputTokens +
      tokens.cacheReadTokens +
      tokens.cacheWrite5mTokens +
      tokens.cacheWrite1hTokens;
    if (promptTokens > price.longPrompt.threshold) {
      return price.longPrompt.price;
    }
  }
  return price;
}

/** API list price for one request, or undefined when the model has no known price. */
export function estimateClaudeRequestCostUsd(
  model: string,
  tokens: ClaudeRequestTokens,
  options: { fast: boolean },
): number | undefined {
  const modelPrice = findModelPrice(model);
  if (!modelPrice) {
    return undefined;
  }
  const price = resolveTokenPrice(modelPrice, tokens, options.fast);
  const perMillion =
    tokens.inputTokens * price.input +
    tokens.cacheWrite5mTokens * price.input * 1.25 +
    tokens.cacheWrite1hTokens * price.input * 2 +
    tokens.cacheReadTokens * price.cacheRead +
    tokens.outputTokens * price.output;
  return perMillion / 1_000_000;
}
