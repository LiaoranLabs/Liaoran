/** Parent directory of an absolute workspace path. Root maps to root. */
export function dirOf(path: string): string {
  if (path === "/") return "/";
  const idx = path.lastIndexOf("/");
  if (idx <= 0) return "/";
  return path.slice(0, idx) || "/";
}

export function stripTrailingSlash(path: string): string {
  return path.endsWith("/") && path.length > 1 ? path.slice(0, -1) : path;
}

/** Join a directory with a basename, normalizing the separator. */
export function joinPath(dir: string, name: string): string {
  return `${stripTrailingSlash(dir)}/${name}`;
}

/**
 * Copy text to the clipboard, with a fallback for insecure contexts.
 * `navigator.clipboard` is `undefined` outside HTTPS / localhost (e.g.
 * dev over `http://host.docker.internal:8787`); fall back to the
 * legacy `document.execCommand("copy")` trick using an off-screen
 * textarea, which still works in those contexts.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // permission denied or some other browser refusal — try the legacy path
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    // Keep it off-screen but visible enough for select() to work.
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "0";
    ta.style.width = "1px";
    ta.style.height = "1px";
    ta.style.padding = "0";
    ta.style.border = "none";
    ta.style.outline = "none";
    ta.style.boxShadow = "none";
    ta.style.background = "transparent";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
