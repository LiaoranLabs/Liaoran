import test from "node:test";
import assert from "node:assert/strict";
import "./__test__/setup-jsdom.ts";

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
  loaders: { loadCommentsForTask: async () => {} },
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
