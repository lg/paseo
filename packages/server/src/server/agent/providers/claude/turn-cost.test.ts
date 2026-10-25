import { describe, expect, it } from "vitest";
import { ClaudeTurnCost } from "./turn-cost.js";

function messageStart(model: string, usage: Record<string, unknown>) {
  return { type: "message_start", message: { model, usage } };
}

function messageDelta(usage: Record<string, unknown>) {
  return { type: "message_delta", usage };
}

describe("ClaudeTurnCost", () => {
  function createTurnCost() {
    return new ClaudeTurnCost({ fallbackModel: () => null, fastMode: () => false });
  }

  it("rises as requests start and report output, and resets per turn", () => {
    const turnCost = createTurnCost();
    expect(turnCost.totalUsd).toBeUndefined();
    expect(turnCost.sessionUsd).toBeUndefined();

    turnCost.observe(messageStart("claude-sonnet-4-6", { input_tokens: 1_000_000 }), "main");
    expect(turnCost.totalUsd).toBeCloseTo(3);

    turnCost.observe(messageDelta({ output_tokens: 100_000 }), "main");
    expect(turnCost.totalUsd).toBeCloseTo(4.5);

    turnCost.observe({ type: "message_stop" }, "main");
    turnCost.observe(
      messageStart("claude-sonnet-4-6", { cache_read_input_tokens: 1_000_000 }),
      "main",
    );
    expect(turnCost.totalUsd).toBeCloseTo(4.8);

    turnCost.beginTurn();
    expect(turnCost.totalUsd).toBeUndefined();
    expect(turnCost.sessionUsd).toBeCloseTo(4.8);

    turnCost.observe(messageStart("claude-sonnet-4-6", { input_tokens: 1_000_000 }), "main");
    expect(turnCost.totalUsd).toBeCloseTo(3);
    expect(turnCost.sessionUsd).toBeCloseTo(7.8);
  });

  it("prices concurrent subagent requests by their own model", () => {
    const turnCost = createTurnCost();
    turnCost.observe(messageStart("claude-opus-5-5", { input_tokens: 1_000_000 }), "main");
    turnCost.observe(messageStart("claude-haiku-4-5", { input_tokens: 1_000_000 }), "toolu_1");
    turnCost.observe(messageDelta({ output_tokens: 1_000_000 }), "toolu_1");
    expect(turnCost.totalUsd).toBeCloseTo(4 + 1 + 5);
  });

  it("splits cache writes by TTL", () => {
    const turnCost = createTurnCost();
    turnCost.observe(
      messageStart("claude-opus-4-6", {
        cache_creation_input_tokens: 2_000_000,
        cache_creation: { ephemeral_1h_input_tokens: 1_000_000 },
      }),
      "main",
    );
    expect(turnCost.totalUsd).toBeCloseTo(6.25 + 10);
  });

  it("prices requests to an abliteration API model", () => {
    const turnCost = createTurnCost();
    turnCost.observe(
      messageStart("abliterated-model", { input_tokens: 1_000_000, output_tokens: 0 }),
      "main",
    );
    turnCost.observe(
      messageDelta({
        input_tokens: 1_000_000,
        output_tokens: 1_000_000,
        cache_creation_input_tokens: 1_000_000,
        cache_read_input_tokens: 1_000_000,
      }),
      "main",
    );
    expect(turnCost.totalUsd).toBeCloseTo(1 + 3 + 1 + 0.1);
  });
});
