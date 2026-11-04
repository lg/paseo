import { describe, expect, it } from "vitest";
import { sampleLoop, toWebKeyframes, type LoopMotion } from "./loop-motion";

const twinkle: LoopMotion = {
  duration: 1000,
  keyframes: [
    { offset: 0, opacity: 0, scale: 0.5 },
    { offset: 0.5, opacity: 1, scale: 1, rotate: 90 },
    { offset: 1, opacity: 0, scale: 0.5, rotate: 180 },
  ],
};

describe("sampleLoop", () => {
  it("returns the keyframe at its offset", () => {
    expect(sampleLoop(twinkle, 0.5)).toEqual({ opacity: 1, scale: 1, rotate: 90 });
  });

  it("interpolates between keyframes", () => {
    expect(sampleLoop(twinkle, 0.25)).toEqual({ opacity: 0.5, scale: 0.75, rotate: 45 });
  });

  it("holds resting values for properties a keyframe leaves out", () => {
    expect(sampleLoop(twinkle, 0).rotate).toBe(0);
  });
});

describe("toWebKeyframes", () => {
  it("writes rotation and scale as one transform", () => {
    expect(toWebKeyframes(twinkle)[1]).toEqual({
      offset: 0.5,
      opacity: 1,
      transform: "rotate(90deg) scale(1)",
    });
  });
});
