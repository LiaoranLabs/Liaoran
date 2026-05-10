/**
 * SwitchableWorkspace — a mutable-pointer wrapper around any
 * `WorkspaceFsLike`, implemented as a JS Proxy with generic method
 * forwarding.
 *
 * Why this exists: Think's `_runInferenceLoop` captures
 * `this.workspace` into the auto-registered file tools' closures
 * **before** `beforeTurn` fires. Reassigning `this.workspace` in
 * `beforeTurn` (or in a tool's execute body) is a no-op for the
 * already-captured tool closures — they keep calling the original.
 * Mutating an existing pointer that the closures hold is the only
 * way to retarget mid-turn or pre-turn-after-construction.
 *
 * Why a Proxy instead of a hand-mirrored class:
 *   - `@cloudflare/shell`'s Workspace API is marked experimental.
 *     A hand-mirrored class drifts silently when upstream adds
 *     methods that Think starts calling. The Proxy auto-forwards
 *     anything Think reaches for — TypeError surfaces immediately
 *     if the upstream surface a method that the underlying target
 *     doesn't implement.
 *   - The forwarding closure reads the current target on each
 *     invocation, so even pre-bound method references (e.g.
 *     `const fn = ws.writeFile`) keep tracking the latest binding
 *     after a `switchTo` call.
 *
 * Cast it back into Think's `Workspace` slot via
 * `as unknown as Workspace`. SwitchableWorkspace satisfies the
 * documented `WorkspaceFsLike` subset; the full `Workspace` class
 * declares private members the Proxy doesn't carry, but Think only
 * invokes the public FS surface, so the cast is sound at runtime.
 */
import type { WorkspaceFsLike } from "@cloudflare/shell";

export type SwitchableWorkspace = WorkspaceFsLike & {
  /**
   * Retarget the proxy. All subsequent forwarded calls — including
   * ones from method references captured before this call — go to
   * the new target.
   */
  switchTo(target: WorkspaceFsLike): void;
};

export function createSwitchableWorkspace(
  initial: WorkspaceFsLike,
): SwitchableWorkspace {
  let current: WorkspaceFsLike = initial;

  return new Proxy({} as SwitchableWorkspace, {
    get(_target, prop) {
      if (prop === "switchTo") {
        return (next: WorkspaceFsLike) => {
          current = next;
        };
      }

      // Hard-undefine `then` so the proxy isn't mistaken for a
      // thenable. Workers RPC stubs are Proxy objects whose `get` trap
      // fabricates a callable for *any* property name — accidentally
      // returning a `then` function would make the await chain treat
      // a tool result as a Promise and re-call into RPC.
      if (prop === "then") return undefined;

      // Forward as a fresh-property-access invocation rather than via
      // `fn.apply(current, args)`: Workers RPC stubs lose their call
      // identity through .apply (the `this`-rebind makes the runtime
      // try to serialize the stub itself as the receiver, surfacing
      // as `Could not serialize object of type "DurableObject"` when
      // the underlying call returns). Reading `current[prop]` lazily
      // on each invocation also preserves the post-switchTo binding
      // for any closures that captured the wrapper earlier.
      return (...args: unknown[]) => {
        const target = current as unknown as Record<
          PropertyKey,
          ((...a: unknown[]) => unknown) | unknown
        >;
        const fn = target[prop as PropertyKey];
        if (typeof fn !== "function") {
          throw new TypeError(
            `SwitchableWorkspace: target has no callable '${String(prop)}'`,
          );
        }
        return (
          target[prop as PropertyKey] as (...a: unknown[]) => unknown
        )(...args);
      };
    },
  });
}
