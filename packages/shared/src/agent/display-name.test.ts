import assert from "node:assert/strict";
import test from "node:test";

import {
  getAgentDisplayName,
  getAgentRunDisplayName,
  localizeDefaultAgentName,
} from "./display-name.ts";

test("localizeDefaultAgentName maps the built-in Liaoran name only", () => {
  assert.equal(localizeDefaultAgentName("Liaoran", "了然"), "了然");
  assert.equal(localizeDefaultAgentName("Liaoran", "Liaoran"), "Liaoran");
  assert.equal(localizeDefaultAgentName("Planner", "了然"), "Planner");
  assert.equal(localizeDefaultAgentName(null, "了然"), null);
});

test("getAgentDisplayName localizes the default Liaoran agent without overwriting custom names", () => {
  assert.equal(
    getAgentDisplayName(
      {
        name: "Liaoran",
        botConfig: { persona: "liaoran" },
      },
      "了然",
    ),
    "了然",
  );
  assert.equal(
    getAgentDisplayName(
      {
        name: "我的了然",
        botConfig: { persona: "liaoran" },
      },
      "了然",
    ),
    "我的了然",
  );
  assert.equal(
    getAgentDisplayName(
      {
        name: "Developer",
        botConfig: { persona: "developer" },
      },
      "了然",
    ),
    "Developer",
  );
  assert.equal(
    getAgentDisplayName(
      {
        name: "",
        botConfig: { persona: "liaoran" },
      },
      "了然",
    ),
    "了然",
  );
});

test("getAgentRunDisplayName prefers the run's stored name, then the live agent, then the fallback", () => {
  // Run's stored name wins and is localized.
  assert.equal(
    getAgentRunDisplayName({ agentName: "Liaoran" }, null, "了然", "ask"),
    "了然",
  );
  // No stored name → resolve from the live agent record.
  assert.equal(
    getAgentRunDisplayName(
      { agentName: null },
      { name: "Planner", botConfig: { persona: "developer" } },
      "了然",
      "ask",
    ),
    "Planner",
  );
  // Neither → caller-supplied fallback (e.g. the run kind).
  assert.equal(
    getAgentRunDisplayName({ agentName: null }, null, "了然", "review"),
    "review",
  );
});
