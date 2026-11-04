import { describe, expect, it } from "vitest";

import { resolveFeatureValues } from "./feature-preferences";

describe("feature-preferences", () => {
  const features = [
    {
      type: "toggle" as const,
      id: "fast_mode",
      label: "Fast",
      value: false,
    },
    {
      type: "toggle" as const,
      id: "plan_mode",
      label: "Plan",
      value: false,
    },
  ];

  it("restores persisted values for available features", () => {
    expect(
      resolveFeatureValues({
        features,
        persistedFeatureValues: {
          plan_mode: true,
          unknown_feature: true,
        },
        localFeatureValues: {},
      }),
    ).toEqual({
      plan_mode: true,
    });
  });

  it("never restores a persisted fast mode", () => {
    const speed = { type: "toggle" as const, label: "Fast", value: false };
    expect(
      resolveFeatureValues({
        features: [
          { ...speed, id: "fast_mode" },
          { ...speed, id: "fast" },
          { ...speed, id: "service_tier" },
        ],
        persistedFeatureValues: { fast_mode: true, fast: true, service_tier: "priority" },
        localFeatureValues: {},
      }),
    ).toEqual({});
  });

  it("prefers local values over persisted values", () => {
    expect(
      resolveFeatureValues({
        features,
        persistedFeatureValues: {
          fast_mode: true,
          plan_mode: false,
        },
        localFeatureValues: {
          fast_mode: false,
        },
      }),
    ).toEqual({
      fast_mode: false,
      plan_mode: false,
    });
  });
});
