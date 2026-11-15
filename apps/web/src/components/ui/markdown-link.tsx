import type { ComponentPropsWithoutRef, MouseEvent } from "react";
import { Link } from "react-router";
import { isSafeInternalHref } from "@/lib/internal-href";

export function MarkdownLink({
  href,
  onClick,
  ...props
}: ComponentPropsWithoutRef<"a">) {
  const stop = (e: MouseEvent<HTMLAnchorElement>) => {
    e.stopPropagation();
    onClick?.(e);
  };
  if (isSafeInternalHref(href))
    return <Link {...props} to={href} onClick={stop} />;
  return (
    <a
      {...props}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={stop}
    />
  );
}
