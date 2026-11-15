import assert from "node:assert/strict";
import { test } from "node:test";
import { UpdateUserProfileInputSchema, validateUserDisplayName } from "./profile.ts";

test("display names support Unicode and trim surrounding spaces", () => {
  assert.deepEqual(validateUserDisplayName("  张三 Alice 🌱  "), {
    name: "张三 Alice 🌱", error: null,
  });
  assert.deepEqual(validateUserDisplayName("名".repeat(100)), {
    name: "名".repeat(100), error: null,
  });
});

test("display names reject empty, long and non-string values", () => {
  for (const value of ["", "   ", "　 "])
    assert.equal(validateUserDisplayName(value).error, "profile.nameRequired");
  assert.equal(validateUserDisplayName("名".repeat(101)).error, "profile.nameTooLong");
  for (const value of [null, undefined, 123, [], {}])
    assert.equal(validateUserDisplayName(value).error, "profile.nameInvalid");
});

test("display names reject controls before trimming", () => {
  for (const value of ["\nAlice", "Alice\t", "A\rB", "A\u0000B", "A\u007fB"])
    assert.equal(validateUserDisplayName(value).error, "profile.nameInvalid");
});

test("profile edits only accept the display name field", () => {
  assert.deepEqual(UpdateUserProfileInputSchema.parse({ name: " Alice " }), { name: "Alice" });
  for (const field of ["id", "email", "kind", "userId", "image"])
    assert.equal(UpdateUserProfileInputSchema.safeParse({ name: "Alice", [field]: "other" }).success, false);
  assert.equal(UpdateUserProfileInputSchema.safeParse({}).success, false);
});
