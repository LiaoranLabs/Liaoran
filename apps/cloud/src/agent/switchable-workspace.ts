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
import type { Workspace } from "@cloudflare/shell";

type WorkspaceFsLike = Pick<
  Workspace,
  | "readFile"
  | "readFileBytes"
  | "writeFile"
  | "writeFileBytes"
  | "appendFile"
  | "exists"
  | "stat"
  | "lstat"
  | "mkdir"
  | "readDir"
  | "rm"
  | "cp"
  | "mv"
  | "symlink"
  | "readlink"
  | "glob"
>;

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

      // Non-function properties pass through verbatim. Critical for
      // host-side semantics like `then` (must be undefined so the
      // proxy isn't accidentally treated as a thenable),
      // `Symbol.toPrimitive`, `Symbol.toStringTag`, etc.
      const value = (current as unknown as Record<PropertyKey, unknown>)[
        prop as PropertyKey
      ];
      if (typeof value !== "function") return value;

      // Lazily re-resolve `current[prop]` on every invocation so
      // pre-captured method references follow the latest target.
      return (...args: unknown[]) => {
        const target = current as unknown as Record<PropertyKey, unknown>;
        const fn = target[prop as PropertyKey];
        if (typeof fn !== "function") {
          throw new TypeError(
            `SwitchableWorkspace: target has no callable '${String(prop)}'`,
          );
        }
        return (fn as (...a: unknown[]) => unknown).apply(current, args);
      };
    },
  });
}
