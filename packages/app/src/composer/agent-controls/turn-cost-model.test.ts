import { describe, expect, it } from "vitest";
import { showsCostForModel } from "./turn-cost-model";

describe("showsCostForModel", () => {
  it("shows the cost for Opus 5.5 at any context size", () => {
    expect(showsCostForModel("claude-opus-5-5")).toBe(true);
    expect(showsCostForModel("claude-opus-5-5[1m]")).toBe(true);
  });

  it("hides the cost for every other model", () => {
    expect(showsCostForModel("claude-opus-5")).toBe(false);
    expect(showsCostForModel("claude-opus-4-8")).toBe(false);
    expect(showsCostForModel("claude-sonnet-5-5")).toBe(false);
    expect(showsCostForModel("claude-fable-5-1")).toBe(false);
    expect(showsCostForModel("gpt-5.5")).toBe(false);
    expect(showsCostForModel(null)).toBe(false);
  });
});
