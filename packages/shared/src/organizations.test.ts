import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "./http/errors.ts";
import {
  ORGANIZATION_LIMIT_ERROR_CODE,
  isOrganizationLimitError,
  spaceRequestHeaders,
  withSpaceQuery,
} from "./organizations.ts";

test("space query keeps existing path, query and hash for browser and native URLs", () => {
  assert.equal(
    withSpaceQuery("/ws?token=abc#tail", "org/a"),
    "/ws?token=abc&spaceId=org%2Fa#tail",
  );
  assert.equal(
    withSpaceQuery("wss://api.test/ws?spaceId=old&token=abc", "org-new"),
    "wss://api.test/ws?spaceId=org-new&token=abc",
  );
  assert.equal(
    withSpaceQuery("/api/file?path=%2Fworkspace%2Fa.pdf", null),
    "/api/file?path=%2Fworkspace%2Fa.pdf",
  );
});

test("personal requests omit the organization header", () => {
  assert.deepEqual(spaceRequestHeaders(), {});
  assert.deepEqual(spaceRequestHeaders("org-a"), {
    "X-Liaoran-Space": "org-a",
  });
});

test("team limits are identified by their API status and code", () => {
  const body = { code: ORGANIZATION_LIMIT_ERROR_CODE };
  assert.equal(
    isOrganizationLimitError(new ApiError("Team limit", 409, body)),
    true,
  );
  for (const error of [
    new Error("Team limit"),
    { status: 409, body },
    new ApiError("Team limit", 403, body),
    new ApiError("Other conflict", 409, { code: "other_conflict" }),
    new ApiError("Other conflict", 409, null),
  ]) {
    assert.equal(isOrganizationLimitError(error), false);
  }
});
