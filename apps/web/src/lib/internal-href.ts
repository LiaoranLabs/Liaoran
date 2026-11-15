const INTERNAL_ORIGIN = "https://liaoran.invalid";
const UNSAFE_CHARACTERS = /[\\\u0000-\u001f\u007f]/;

export function isSafeInternalHref(href: unknown): href is string {
  if (
    typeof href !== "string" ||
    !href.startsWith("/") ||
    href.startsWith("//") ||
    UNSAFE_CHARACTERS.test(href)
  )
    return false;
  try {
    let pathname = new URL(href, INTERNAL_ORIGIN).pathname;
    for (let depth = 0; depth < 5; depth++) {
      if (pathname.startsWith("//") || UNSAFE_CHARACTERS.test(pathname))
        return false;
      const normalized = new URL(pathname, INTERNAL_ORIGIN);
      if (
        normalized.origin !== INTERNAL_ORIGIN ||
        normalized.pathname.startsWith("//")
      )
        return false;
      const decoded = decodeURIComponent(pathname);
      if (decoded === pathname) return true;
      pathname = decoded;
    }
  } catch {
    return false;
  }
  return false;
}
