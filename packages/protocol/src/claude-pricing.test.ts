import { describe, expect, it } from "vitest";
import { estimateClaudeRequestCostUsd, getClaudeModelRates } from "./claude-pricing.js";

const NO_TOKENS = {
  inputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
  outputTokens: 0,
};

describe("estimateClaudeRequestCostUsd", () => {
  it("prices every token category at the model's list rate", () => {
    const cost = estimateClaudeRequestCostUsd(
      "claude-opus-4-6[1m]",
      {
        inputTokens: 1_000_000,
        cacheWrite5mTokens: 1_000_000,
        cacheWrite1hTokens: 1_000_000,
        cacheReadTokens: 1_000_000,
        outputTokens: 1_000_000,
      },
      { fast: false },
    );
    expect(cost).toBeCloseTo(5 + 6.25 + 10 + 0.5 + 25);
  });

  it("uses fast mode rates only for models that have them", () => {
    const tokens = { ...NO_TOKENS, inputTokens: 1_000_000, outputTokens: 1_000_000 };
    expect(estimateClaudeRequestCostUsd("claude-opus-5-5", tokens, { fast: true })).toBeCloseTo(48);
    expect(estimateClaudeRequestCostUsd("claude-opus-4-7", tokens, { fast: true })).toBeCloseTo(30);
  });

  it("strips date suffixes and returns undefined for unknown models", () => {
    const tokens = { ...NO_TOKENS, outputTokens: 1_000_000 };
    expect(
      estimateClaudeRequestCostUsd("claude-sonnet-4-5-20250929", tokens, { fast: false }),
    ).toBeCloseTo(15);
    expect(estimateClaudeRequestCostUsd("glm-4.6", tokens, { fast: false })).toBeUndefined();
  });

  it("prices abliteration API models with cache writes at the input rate", () => {
    const cost = estimateClaudeRequestCostUsd(
      "abliterated-model-large-v2",
      {
        inputTokens: 1_000_000,
        cacheWrite5mTokens: 1_000_000,
        cacheWrite1hTokens: 1_000_000,
        cacheReadTokens: 1_000_000,
        outputTokens: 1_000_000,
      },
      { fast: false },
    );
    expect(cost).toBeCloseTo(3 + 3 + 3 + 0.3 + 5);
  });
});

describe("getClaudeModelRates", () => {
  it("returns the label and the standard and fast rates", () => {
    expect(getClaudeModelRates("claude-opus-5-5[1m]")).toEqual({
      label: "Opus 5.5",
      input: 4,
      output: 20,
      fast: { input: 8, output: 40 },
      isApiModel: false,
    });
    expect(getClaudeModelRates("claude-sonnet-4-6")).toEqual({
      label: "Sonnet 4.6",
      input: 3,
      output: 15,
      isApiModel: false,
    });
    expect(getClaudeModelRates("abliterated-model-large-flash")).toEqual({
      label: "Abliterated Large Flash",
      input: 1,
      output: 2,
      isApiModel: true,
    });
    expect(getClaudeModelRates("gpt-5.2")).toBeUndefined();
  });
});
