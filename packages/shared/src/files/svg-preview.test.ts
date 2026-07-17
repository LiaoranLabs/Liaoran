import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  validateNativeSvgPreviewAst,
  type SvgPreviewAstNode,
} from "./svg-preview.ts";

function node(
  tag: string,
  props: Record<string, unknown> = {},
  children: SvgPreviewAstNode[] = [],
): SvgPreviewAstNode {
  return { children, props, tag };
}

describe("validateNativeSvgPreviewAst", () => {
  it("accepts normal shapes and embedded raster images", () => {
    const ast = node("svg", {}, [
      node("rect"),
      node("image", { href: "data:image/png;base64,iVBORw0KGgo=" }),
    ]);

    assert.deepEqual(validateNativeSvgPreviewAst(ast), { ok: true });
  });

  it("rejects non-SVG roots and foreign objects", () => {
    assert.deepEqual(validateNativeSvgPreviewAst(node("html")), {
      ok: false,
      reason: "invalid_root",
    });
    assert.deepEqual(
      validateNativeSvgPreviewAst(node("svg", {}, [node("foreignObject")])),
      { ok: false, reason: "foreign_object" },
    );
  });

  it("rejects image nodes that can issue external requests", () => {
    assert.deepEqual(
      validateNativeSvgPreviewAst(
        node("svg", {}, [
          node("image", { xlinkHref: "https://example.com/pixel.png" }),
        ]),
      ),
      { ok: false, reason: "external_image" },
    );
    assert.deepEqual(
      validateNativeSvgPreviewAst(
        node("svg", {}, [node("image", { href: 123 })]),
      ),
      { ok: false, reason: "external_image" },
    );
  });

  it("bounds recursive conversion by depth and node count", () => {
    const deep = node("svg", {}, [node("g", {}, [node("path")])]);
    assert.deepEqual(validateNativeSvgPreviewAst(deep, { maxDepth: 2 }), {
      ok: false,
      reason: "max_depth",
    });

    const wide = node("svg", {}, [node("path"), node("path")]);
    assert.deepEqual(validateNativeSvgPreviewAst(wide, { maxNodes: 2 }), {
      ok: false,
      reason: "max_nodes",
    });
  });
});
