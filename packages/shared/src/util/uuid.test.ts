import assert from "node:assert/strict";
import test from "node:test";

import { uuidFromRandomValues } from "./uuid.ts";

test("uuidFromRandomValues generates a v4 UUID from supplied bytes", () => {
  const uuid = uuidFromRandomValues((array) => {
    for (let index = 0; index < array.length; index += 1) {
      array[index] = index;
    }
    return array;
  });

  assert.equal(uuid, "00010203-0405-4607-8809-0a0b0c0d0e0f");
});
