import { describe, expect, it } from "vitest";
import { resolveCostDisplay } from "./turn-cost-model";

describe("resolveCostDisplay", () => {
  it("shows the fast cost for Opus 5.5 in fast mode at any context size", () => {
    expect(resolveCostDisplay({ model: "claude-opus-5-5", isFastModeOn: true })).toBe("fast");
    expect(resolveCostDisplay({ model: "claude-opus-5-5[1m]", isFastModeOn: true })).toBe("fast");
    expect(resolveCostDisplay({ model: "claude-opus-5-5", isFastModeOn: false })).toBeNull();
  });

  it("hides the cost for every other Claude model and unknown models", () => {
    for (const model of [
      "claude-opus-5",
      "claude-opus-4-8",
      "claude-sonnet-5-5",
      "claude-fable-5-1",
      "gpt-5.5",
      null,
    ]) {
      expect(resolveCostDisplay({ model, isFastModeOn: true })).toBeNull();
    }
  });

  it("shows the API cost for abliteration models with or without fast mode", () => {
    expect(resolveCostDisplay({ model: "abliterated-model-large-v2", isFastModeOn: false })).toBe(
      "api",
    );
    expect(resolveCostDisplay({ model: "abliterated-model", isFastModeOn: true })).toBe("api");
  });
});
