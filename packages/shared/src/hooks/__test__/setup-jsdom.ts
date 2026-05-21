// Shared JSDOM bootstrap for the package's node-runtime tests.
// `node --test --experimental-strip-types` has no DOM, so
// @testing-library/react needs us to install one. Both
// use-collections-context.test.ts and use-labels.test.ts called the
// same boilerplate inline before this helper existed.

// @ts-expect-error — jsdom ships no types and we don't want to add
// @types/jsdom to the shared package just for tests. The DOM globals
// installed here are enough for @testing-library/react to mount.
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/",
  pretendToBeVisual: true,
});
const g = globalThis as Record<string, unknown>;
g.window ??= dom.window;
g.document ??= dom.window.document;
g.HTMLElement ??= dom.window.HTMLElement;
g.Element ??= dom.window.Element;
g.Node ??= dom.window.Node;
// Skip globalThis.navigator — Node 22 exposes it as a read-only getter
// and @testing-library/react only needs `document` to mount a root.
