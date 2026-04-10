import { describe, expect, it } from "vitest";

import {
  getTemplateSelectedTools,
  updateTemplateToolsOverride,
} from "./agent-template-picker.helpers";

describe("agent template picker helpers", () => {
  it("falls back to template tools when no override exists", () => {
    expect(getTemplateSelectedTools(["board_view", "card_update"])).toEqual([
      "board_view",
      "card_update",
    ]);
  });

  it("prefers override tools, including an explicit empty override", () => {
    expect(
      getTemplateSelectedTools(["board_view", "card_update"], {
        tools: ["web_search"],
      })
    ).toEqual(["web_search"]);

    expect(
      getTemplateSelectedTools(["board_view", "card_update"], {
        tools: [],
      })
    ).toEqual([]);
  });

  it("updates tools without dropping other override fields", () => {
    expect(
      updateTemplateToolsOverride(
        {
          name: "Custom Agent",
          provider: "openai",
        },
        ["board_view"]
      )
    ).toEqual({
      name: "Custom Agent",
      provider: "openai",
      tools: ["board_view"],
    });
  });
});
