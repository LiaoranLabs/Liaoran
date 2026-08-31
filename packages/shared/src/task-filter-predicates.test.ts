import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  filterSectionsForProjectFilter,
  getSectionFilterProjectId,
  reconcileSectionIdsForProjectFilter,
  shouldShowSectionFilter,
} from "./task-filter-predicates.ts";

const sections = [
  { id: "s1", projectId: "p1" },
  { id: "s2", projectId: "p1" },
  { id: "s3", projectId: "p2" },
];

describe("section filter project selection", () => {
  it("is available only for one concrete project", () => {
    assert.equal(getSectionFilterProjectId([]), null);
    assert.equal(getSectionFilterProjectId(["none"]), null);
    assert.equal(getSectionFilterProjectId(["p1"]), "p1");
    assert.equal(getSectionFilterProjectId(["none", "p1"]), "p1");
    assert.equal(getSectionFilterProjectId(["p1", "p2"]), null);

    assert.equal(shouldShowSectionFilter(["p1"]), true);
    assert.equal(shouldShowSectionFilter(["p1", "p2"]), false);
  });

  it("scopes section options to the selected project", () => {
    assert.deepEqual(
      filterSectionsForProjectFilter(sections, ["p1"]).map(
        (section) => section.id,
      ),
      ["s1", "s2"],
    );
    assert.deepEqual(
      filterSectionsForProjectFilter(sections, ["p2"]).map(
        (section) => section.id,
      ),
      ["s3"],
    );
    assert.deepEqual(
      filterSectionsForProjectFilter(sections, ["p1", "p2"]),
      [],
    );
    assert.deepEqual(filterSectionsForProjectFilter(sections, ["none"]), []);
  });

  it("reconciles section selections when the project filter changes", () => {
    assert.deepEqual(
      reconcileSectionIdsForProjectFilter(["s1", "s3", "none"], sections, [
        "p1",
      ]),
      ["s1", "none"],
    );
    assert.deepEqual(
      reconcileSectionIdsForProjectFilter(["s1", "none"], sections, []),
      [],
    );
    assert.deepEqual(
      reconcileSectionIdsForProjectFilter(["s1", "s3"], sections, ["p1", "p2"]),
      [],
    );
  });
});
