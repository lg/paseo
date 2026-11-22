import { describe, expect, it } from "vitest";
import { isNativeStreamMeasured } from "./native-history-start-geometry";

const KEY = "native-virtualized";

describe("isNativeStreamMeasured", () => {
  it("waits for the list to place its rows", () => {
    expect(
      isNativeStreamMeasured({
        containerKey: KEY,
        viewportMeasuredForKey: KEY,
        contentMeasuredForKey: null,
        rowCount: 3,
      }),
    ).toBe(false);
    expect(
      isNativeStreamMeasured({
        containerKey: KEY,
        viewportMeasuredForKey: KEY,
        contentMeasuredForKey: KEY,
        rowCount: 3,
      }),
    ).toBe(true);
  });

  it("counts an empty chat as measured once its viewport is, since it has no rows to place", () => {
    expect(
      isNativeStreamMeasured({
        containerKey: KEY,
        viewportMeasuredForKey: KEY,
        contentMeasuredForKey: null,
        rowCount: 0,
      }),
    ).toBe(true);
  });

  it("waits for the viewport even when the chat is empty", () => {
    expect(
      isNativeStreamMeasured({
        containerKey: KEY,
        viewportMeasuredForKey: null,
        contentMeasuredForKey: null,
        rowCount: 0,
      }),
    ).toBe(false);
  });
});
