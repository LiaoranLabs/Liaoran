
import type { WorkspaceFsLike } from "@cloudflare/shell";

export type SwitchableWorkspace = WorkspaceFsLike & {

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






      if (prop === "then") return undefined;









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
