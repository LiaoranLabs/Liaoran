const REMOVED_ELEMENTS = new Set([
  "base",
  "embed",
  "frame",
  "iframe",
  "object",
  "script",
]);
const URL_ATTRIBUTES = new Set([
  "action",
  "data",
  "formaction",
  "href",
  "poster",
  "src",
  "xlink:href",
]);

function relWithSafetyTokens(value: string | null): string {
  const tokens = new Set(
    (value ?? "")
      .split(/\s+/)
      .map((token) => token.trim().toLowerCase())
      .filter(Boolean),
  );
  tokens.add("noreferrer");
  tokens.add("noopener");
  return [...tokens].join(" ");
}

function hardenElement(element: Element): void {
  const tagName = element.tagName.toLowerCase();
  if (REMOVED_ELEMENTS.has(tagName)) {
    element.remove();
    return;
  }
  if (tagName === "meta") {
    const name = element.getAttribute("name")?.trim().toLowerCase();
    const httpEquiv = element
      .getAttribute("http-equiv")
      ?.trim()
      .toLowerCase();
    if (name === "referrer" || httpEquiv === "refresh") {
      element.remove();
      return;
    }
  }

  for (const [name, value] of [...element.attributes]) {
    const normalizedName = name.toLowerCase();
    if (normalizedName.startsWith("on") || normalizedName === "srcdoc") {
      element.removeAttribute(name);
      continue;
    }
    if (
      URL_ATTRIBUTES.has(normalizedName) &&
      /^\s*javascript\s*:/i.test(value)
    ) {
      element.removeAttribute(name);
      continue;
    }
    if (normalizedName === "referrerpolicy") {
      element.setAttribute(name, "no-referrer");
    }
  }

  if (tagName === "a" || tagName === "area") {
    element.setAttribute("referrerpolicy", "no-referrer");
    element.setAttribute(
      "rel",
      relWithSafetyTokens(element.getAttribute("rel")),
    );
    element.removeAttribute("ping");
  }
}

export function hardenWorkspaceShareHtml(response: Response): Response {
  return new HTMLRewriter()
    .on("*", { element: hardenElement })
    .transform(response);
}
