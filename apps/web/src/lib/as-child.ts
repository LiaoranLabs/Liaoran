import * as React from "react";

/**
 * Translates radix-style `asChild` + children into Base UI's `render` prop.
 * Lets callers keep `<Trigger asChild><Button/></Trigger>` even though Base UI
 * only accepts `render={<Button/>}`.
 *
 * Returns the JSX element form only; callers passing the function form should
 * route it through the underlying `render` prop directly.
 */
export function asChildToRender(
  asChild: boolean | undefined,
  children: React.ReactNode,
): React.ReactElement<Record<string, unknown>> | undefined {
  if (asChild && React.isValidElement(children)) {
    return children as React.ReactElement<Record<string, unknown>>;
  }
  return undefined;
}
