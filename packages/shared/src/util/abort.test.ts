import assert from "node:assert/strict";
import { test } from "node:test";
import {
  abortWithReason,
  getAbortReason,
  throwIfAborted,
} from "./abort.ts";

test("abort checks accept signals without throwIfAborted or reason", () => {
  const signal = { aborted: false } as AbortSignal;
  assert.doesNotThrow(() => throwIfAborted(signal));
  assert.doesNotThrow(() => throwIfAborted(null));
  assert.doesNotThrow(() => throwIfAborted());
  const aborted = { aborted: true } as AbortSignal;
  assert.throws(() => throwIfAborted(aborted), { name: "AbortError" });
});

test("legacy controllers expose their reason before abort listeners run", () => {
  const signal = { aborted: false };
  let observedReason: unknown;
  let aborts = 0;
  const controller = {
    signal,
    abort() {
      signal.aborted = true;
      aborts++;
      observedReason = getAbortReason(signal as AbortSignal);
    },
  } as AbortController;
  const reason = new Error("account changed");
  abortWithReason(controller, reason);
  assert.equal(observedReason, reason);
  assert.throws(
    () => throwIfAborted(controller.signal),
    (error) => error === reason,
  );
  abortWithReason(controller, new Error("later cancellation"));
  assert.equal(getAbortReason(controller.signal), reason);
  assert.equal(aborts, 1);
});

test("abort helpers preserve modern signals and explicit null reasons", () => {
  const controller = new AbortController();
  abortWithReason(controller, null);
  assert.equal(getAbortReason(controller.signal), null);
  assert.equal(Object.hasOwn(controller.signal, "reason"), false);
  assert.throws(
    () => throwIfAborted(controller.signal),
    (error) => error === null,
  );
});

test("legacy controllers get a default AbortError when no reason is supplied", () => {
  const signal = { aborted: false };
  const controller = {
    signal,
    abort() {
      signal.aborted = true;
    },
  } as AbortController;
  abortWithReason(controller);
  assert.throws(() => throwIfAborted(controller.signal), {
    name: "AbortError",
  });
});
