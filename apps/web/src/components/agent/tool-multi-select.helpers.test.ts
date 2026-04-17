import { describe, expect, it } from "vitest";

import {
  getToolGroups,
  getTriggerBadgeNames,
  mergeSelectedToolsWithCatalog,
  toggleToolSelection,
  toggleGroupSelection,
  type ToolOption,
} from "./tool-multi-select.helpers";

const tools: ToolOption[] = [
  {
    name: "board_view",
    description: "View the board and current card state",
    isReadOnly: true,
    category: "board",
  },
  {
    name: "card_update",
    description: "Update card metadata and status",
    isReadOnly: false,
    category: "board",
  },
  {
    name: "web_search",
    description: "Search the public web for recent information",
    isReadOnly: true,
    category: "web",
  },
  {
    name: "file_read",
    description: "Read a file from disk",
    isReadOnly: true,
    category: "files",
  },
];

describe("tool multi select helpers", () => {
  it("groups tools by category in defined order", () => {
    const groups = getToolGroups(tools, "");
    expect(groups.map((g) => g.key)).toEqual(["files", "board", "web"]);
    expect(groups[1].tools).toEqual([tools[0], tools[1]]);
  });

  it("filters tools by name, description, or category", () => {
    expect(getToolGroups(tools, "board")).toEqual([
      {
        key: "board",
        label: "Board Management",
        tools: [tools[0], tools[1]],
      },
    ]);

    expect(getToolGroups(tools, "update")).toEqual([
      {
        key: "board",
        label: "Board Management",
        tools: [tools[1]],
      },
    ]);

    expect(getToolGroups(tools, "web")).toEqual([
      {
        key: "web",
        label: "Web",
        tools: [tools[2]],
      },
    ]);
  });

  it("returns stable trigger badges in available tool order", () => {
    expect(getTriggerBadgeNames(["web_search", "board_view"], tools, 2)).toEqual([
      "board_view",
      "web_search",
    ]);
  });

  it("keeps selected tools visible even when they are outside the fetched catalog", () => {
    expect(
      mergeSelectedToolsWithCatalog(["board_view", "shell"], tools).map((tool) => tool.name)
    ).toEqual(["board_view", "card_update", "web_search", "file_read", "shell"]);

    expect(getTriggerBadgeNames(["shell", "board_view"], tools, 2)).toEqual([
      "board_view",
      "shell",
    ]);
  });

  it("toggles a tool selection without duplicating entries", () => {
    expect(toggleToolSelection(["board_view"], "card_update")).toEqual([
      "board_view",
      "card_update",
    ]);

    expect(toggleToolSelection(["board_view", "card_update"], "board_view")).toEqual([
      "card_update",
    ]);
  });

  it("toggles an entire group on and off", () => {
    // Select all in group
    expect(toggleGroupSelection([], ["board_view", "card_update"])).toEqual([
      "board_view",
      "card_update",
    ]);

    // Deselect all in group when all are selected
    expect(
      toggleGroupSelection(["board_view", "card_update", "web_search"], ["board_view", "card_update"])
    ).toEqual(["web_search"]);

    // Select remaining when partially selected
    expect(
      toggleGroupSelection(["board_view"], ["board_view", "card_update"])
    ).toEqual(["board_view", "card_update"]);
  });
});
