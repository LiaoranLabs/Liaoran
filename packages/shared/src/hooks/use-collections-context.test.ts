import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error — jsdom ships no types and we don't want to add
// @types/jsdom to the shared package just for one test. The DOM
// globals we install below are enough for @testing-library/react.
import { JSDOM } from "jsdom";

// @testing-library/react needs a DOM. node --test has no DOM, so we
// install one before importing anything that touches `document`. The
// shared package keeps the DOM dep at the workspace root (jsdom is
// already pulled in by other packages) so we don't add to our own
// dependency surface.
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/",
  pretendToBeVisual: true,
});
const g = globalThis as unknown as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
g.HTMLElement = dom.window.HTMLElement;
g.Element = dom.window.Element;
g.Node = dom.window.Node;
// Skip globalThis.navigator — Node 22 exposes it as a read-only getter
// and @testing-library/react only needs `document` to mount a root.

const { render } = await import("@testing-library/react");
const React = await import("react");
const { CollectionProvider, useCollections } = await import(
  "./use-collections-context.ts"
);
type Collections = import("./use-collections-context.ts").Collections;

const fakeCollections = {
  tasks: { kind: "tasks-fake" },
  projects: { kind: "projects-fake" },
  sections: { kind: "sections-fake" },
  labels: { kind: "labels-fake" },
  comments: { kind: "comments-fake" },
} as unknown as Collections;

test("useCollections returns provided value", () => {
  let captured: Collections | null = null;
  function Probe() {
    captured = useCollections();
    return null;
  }
  render(
    React.createElement(CollectionProvider, {
      value: fakeCollections,
      children: React.createElement(Probe),
    }),
  );
  assert.equal(captured, fakeCollections);
});

test("useCollections throws when used outside provider", () => {
  function Probe() {
    useCollections();
    return null;
  }
  assert.throws(
    () => render(React.createElement(Probe)),
    /CollectionProvider/,
  );
});
