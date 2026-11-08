import assert from "node:assert/strict";
import { test } from "node:test";
import { BILLING_UNLIMITED_QUOTA } from "../billing/usage.ts";
import {
  getWorkspaceUploadLimitViolation,
  planUploadLimits,
  WORKSPACE_MAX_BYTES,
} from "./workspace-upload.ts";

function file(name: string, size: number) {
  return { name, size, relativePath: name };
}

test("upload validation honors each finite plan's configured file limit", () => {
  for (const [plan, megabytes] of [
    ["free", 10],
    ["pro", 100],
  ] as const) {
    const maxFileBytes = megabytes * 1024 ** 2;
    const limits = planUploadLimits({
      maxFileBytes,
      workspaceBytes: WORKSPACE_MAX_BYTES,
    });
    assert.equal(
      getWorkspaceUploadLimitViolation(
        [file("report.csv", maxFileBytes)],
        limits,
      ),
      null,
      plan,
    );
    assert.deepEqual(
      getWorkspaceUploadLimitViolation(
        [file("report.csv", maxFileBytes + 1)],
        limits,
      ),
      {
        code: "file_too_large",
        name: "report.csv",
        size: maxFileBytes + 1,
        max: maxFileBytes,
      },
      plan,
    );
  }
});

test("unlimited file quotas retain the native total capacity without a 100 MB cap", () => {
  for (const maxFileBytes of [BILLING_UNLIMITED_QUOTA, Infinity]) {
    const options = { maxFileBytes, maxTotalBytes: Infinity };
    for (const size of [100 * 1024 ** 2 + 1, WORKSPACE_MAX_BYTES]) {
      assert.equal(
        getWorkspaceUploadLimitViolation([file("report.csv", size)], options),
        null,
      );
    }
    assert.deepEqual(
      getWorkspaceUploadLimitViolation(
        [file("report.csv", WORKSPACE_MAX_BYTES + 1)],
        options,
      ),
      {
        code: "total_too_large",
        size: WORKSPACE_MAX_BYTES + 1,
        max: WORKSPACE_MAX_BYTES,
      },
    );
  }
});

test("upload validation caps the combined size of individually valid files", () => {
  const maxFileBytes = 100 * 1024 ** 2;
  const count = Math.floor(WORKSPACE_MAX_BYTES / maxFileBytes);
  const files = Array.from({ length: count }, (_, i) =>
    file(`report-${i}.csv`, maxFileBytes),
  );
  const options = { maxFileBytes, maxTotalBytes: Infinity };
  assert.equal(getWorkspaceUploadLimitViolation(files, options), null);
  files.push(file("last.csv", maxFileBytes));
  assert.deepEqual(getWorkspaceUploadLimitViolation(files, options), {
    code: "total_too_large",
    size: (count + 1) * maxFileBytes,
    max: WORKSPACE_MAX_BYTES,
  });
});
