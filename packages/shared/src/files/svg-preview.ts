export interface SvgPreviewAstNode {
  children: readonly (SvgPreviewAstNode | string)[];
  props: Readonly<Record<string, unknown>>;
  tag: string;
}

export type SvgPreviewValidationResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "external_image"
        | "foreign_object"
        | "invalid_root"
        | "max_depth"
        | "max_nodes";
    };

export interface SvgPreviewValidationOptions {
  maxDepth?: number;
  maxNodes?: number;
}

const EMBEDDED_RASTER_IMAGE =
  /^data:image\/(?:avif|bmp|gif|heic|heif|jpe?g|png|webp);base64,/i;

/**
 * Validate the AST produced by react-native-svg before it is recursively
 * converted into native elements. This is intentionally stricter than a
 * browser image context: native <image> nodes would otherwise be free to
 * issue network requests.
 */
export function validateNativeSvgPreviewAst(
  root: SvgPreviewAstNode,
  options: SvgPreviewValidationOptions = {},
): SvgPreviewValidationResult {
  if (root.tag !== "svg") return { ok: false, reason: "invalid_root" };

  const maxDepth = options.maxDepth ?? 128;
  const maxNodes = options.maxNodes ?? 20_000;
  const pending: Array<{ depth: number; node: SvgPreviewAstNode }> = [
    { depth: 1, node: root },
  ];
  let nodeCount = 0;

  while (pending.length > 0) {
    const current = pending.pop()!;
    nodeCount += 1;
    if (nodeCount > maxNodes) return { ok: false, reason: "max_nodes" };
    if (current.depth > maxDepth) return { ok: false, reason: "max_depth" };

    const tag = current.node.tag.toLowerCase();
    if (tag === "foreignobject") {
      return { ok: false, reason: "foreign_object" };
    }
    if (tag === "image" || tag === "feimage") {
      const href = current.node.props.href ?? current.node.props.xlinkHref;
      if (
        href != null &&
        (typeof href !== "string" ||
          !EMBEDDED_RASTER_IMAGE.test(href.trim()))
      ) {
        return { ok: false, reason: "external_image" };
      }
    }

    for (const child of current.node.children) {
      if (typeof child !== "string") {
        pending.push({ depth: current.depth + 1, node: child });
      }
    }
  }

  return { ok: true };
}
