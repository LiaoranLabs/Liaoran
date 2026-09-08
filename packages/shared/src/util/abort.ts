/** React Native's AbortSignal may expose only `aborted`, without the newer APIs. */
export function getAbortReason(signal: AbortSignal): unknown {
  return "reason" in signal
    ? signal.reason
    : new DOMException("The operation was aborted.", "AbortError");
}

export function throwIfAborted(signal?: AbortSignal | null): void {
  if (signal?.aborted) throw getAbortReason(signal);
}

export function abortWithReason(
  controller: AbortController,
  reason: unknown = new DOMException(
    "The operation was aborted.",
    "AbortError",
  ),
): void {
  if (controller.signal.aborted) return;
  if (!("reason" in controller.signal)) {
    // The legacy controller ignores abort(reason). Publish it before listeners
    // run so linked requests keep the original cancellation reason.
    Object.defineProperty(controller.signal, "reason", {
      value: reason,
      configurable: true,
    });
  }
  controller.abort(reason);
}
