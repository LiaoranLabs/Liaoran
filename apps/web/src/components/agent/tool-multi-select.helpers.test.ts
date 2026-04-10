import { describe, expect, it } from "vitest";

import {
  getToolGroups,
  getTriggerBadgeNames,
  toggleToolSelection,
  type ToolOption,
} from "./tool-multi-select.helpers";

const tools: ToolOption[] = [
  {
    name: "board_view",
    description: "View the board and current card state",
    isReadOnly: true,
  },
  {
    name: "card_update",
    description: "Update card metadata and status",
    isReadOnly: false,
  },
  {
    name: "web_search",
    description: "Search the public web for recent information",
    isReadOnly: true,
  },
];

describe("tool multi select helpers", () => {
  it("filters tools by name or description and groups them by access mode", () => {
    expect(getToolGroups(tools, "board")).toEqual([
      {
        key: "read-only",
        label: "Read-only",
        tools: [tools[0]],
      },
    ]);

    expect(getToolGroups(tools, "update")).toEqual([
      {
        key: "editable",
        label: "Can modify state",
        tools: [tools[1]],
      },
    ]);
  });

  it("returns stable trigger badges in available tool order", () => {
    expect(getTriggerBadgeNames(["web_search", "board_view"], tools, 2)).toEqual([
      "board_view",
      "web_search",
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
});
