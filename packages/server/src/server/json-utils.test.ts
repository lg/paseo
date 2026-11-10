import { expect, test } from "vitest";
import { ensureValidJson } from "./json-utils.js";

test("ensureValidJson omits undefined properties and nulls undefined array items", () => {
  expect(ensureValidJson({ kept: null, dropped: undefined, list: [undefined, 1] })).toEqual({
    kept: null,
    list: [null, 1],
  });
  expect(Object.keys(ensureValidJson({ dropped: undefined }))).toEqual([]);
});
