import { describe, expect, it } from "vitest";
import type { ChecklistItem } from "@liaoran/shared";

import {
  applyChecklistItemEdit,
  cancelChecklistItemEdit,
  getAgentTaskStatusLabelKey,
  getCardMemberPickerUsers,
  parseChecklist,
  serializeChecklist,
  shouldShowForceRunAction,
  shouldSkipDirectRunAfterForceRunPrep,
  shouldSubmitCardCommentShortcut,
  startChecklistItemEdit,
  syncChecklistItemEdit,
} from "./card-detail-modal.helpers";

const checklistItems: ChecklistItem[] = [
  { id: "item-1", text: "Original title", done: false },
  { id: "item-2", text: "Done item", done: true },
];

const projectUsers = [
  { id: "human-1", name: "Current Admin", isBot: false, role: "admin" },
  { id: "human-2", name: "Former Assignee", isBot: false, role: "member" },
  { id: "human-3", name: "Past Collaborator", isBot: false, role: "member" },
  { id: "bot-1", name: "Planner Bot", isBot: true, role: "agent" },
  { id: "bot-2", name: "Reviewer Bot", isBot: true, role: "agent" },
];

describe("card detail modal helpers", () => {
  describe("parseChecklist", () => {
    it("returns checklist items for valid serialized arrays", () => {
      expect(parseChecklist(JSON.stringify(checklistItems))).toEqual(checklistItems);
    });

    it("returns an empty list for invalid or non-array payloads", () => {
      expect(parseChecklist(null)).toEqual([]);
      expect(parseChecklist("")).toEqual([]);
      expect(parseChecklist("not json")).toEqual([]);
      expect(parseChecklist(JSON.stringify({ id: "item-1" }))).toEqual([]);
    });
  });

  describe("serializeChecklist", () => {
    it("serializes non-empty checklists and clears empty ones", () => {
      expect(serializeChecklist(checklistItems)).toBe(JSON.stringify(checklistItems));
      expect(serializeChecklist([])).toBeNull();
    });
  });

  describe("editing state", () => {
    it("starts editing with the existing item text unless the checklist is locked", () => {
      expect(startChecklistItemEdit(checklistItems[0], false)).toEqual({
        editingItemId: "item-1",
        editingText: "Original title",
      });

      expect(startChecklistItemEdit(checklistItems[0], true)).toEqual(
        cancelChecklistItemEdit(),
      );
    });

    it("cancels editing when the checklist locks or the edited item disappears", () => {
      expect(
        syncChecklistItemEdit(
          checklistItems,
          { editingItemId: "item-1", editingText: "Draft title" },
          true,
        ),
      ).toEqual(cancelChecklistItemEdit());

      expect(
        syncChecklistItemEdit(
          checklistItems.slice(1),
          { editingItemId: "item-1", editingText: "Draft title" },
          false,
        ),
      ).toEqual(cancelChecklistItemEdit());
    });

    it("keeps the current edit state while the item still exists and remains unlocked", () => {
      expect(
        syncChecklistItemEdit(
          checklistItems,
          { editingItemId: "item-1", editingText: "Draft title" },
          false,
        ),
      ).toEqual({
        editingItemId: "item-1",
        editingText: "Draft title",
      });
    });
  });

  describe("getAgentTaskStatusLabelKey", () => {
    it("maps each agent task status to the expected translation key", () => {
      expect(getAgentTaskStatusLabelKey("pending")).toBe("board.agentQueued");
      expect(getAgentTaskStatusLabelKey("running")).toBe("agent.running");
      expect(getAgentTaskStatusLabelKey("completed")).toBe("agent.completed");
      expect(getAgentTaskStatusLabelKey("failed")).toBe("agent.failed");
    });

    it("keeps queued tasks on the queued label instead of the draft/not-ready fallback", () => {
      expect(getAgentTaskStatusLabelKey("pending")).not.toBe("board.status.draft");
    });
  });

  describe("getCardMemberPickerUsers", () => {
    it("keeps the current logged-in admin selectable, hides historical humans, and keeps project bots", () => {
      expect(
        getCardMemberPickerUsers({
          users: projectUsers,
          sessionUserId: "human-1",
        }),
      ).toEqual([
        { id: "human-1", name: "Current Admin", isBot: false, role: "admin" },
        { id: "bot-1", name: "Planner Bot", isBot: true, role: "agent" },
        { id: "bot-2", name: "Reviewer Bot", isBot: true, role: "agent" },
      ]);
    });

    it("falls back to only project bots when there is no current session user", () => {
      expect(
        getCardMemberPickerUsers({
          users: projectUsers,
          sessionUserId: null,
        }),
      ).toEqual([
        { id: "bot-1", name: "Planner Bot", isBot: true, role: "agent" },
        { id: "bot-2", name: "Reviewer Bot", isBot: true, role: "agent" },
      ]);
    });
  });

  describe("shouldShowForceRunAction", () => {
    it("shows force-run for ready cards with no dependency blockers", () => {
      expect(
        shouldShowForceRunAction({
          cardStatus: "ready",
          blockedBy: null,
          hasRunnableAgent: true,
          isLocked: false,
          staleInProgress: false,
        }),
      ).toBe(true);
    });

    it("hides force-run for ready cards that are still blocked by dependencies", () => {
      expect(
        shouldShowForceRunAction({
          cardStatus: "ready",
          blockedBy: JSON.stringify(["dep-1"]),
          hasRunnableAgent: true,
          isLocked: false,
          staleInProgress: false,
        }),
      ).toBe(false);
    });

    it("still shows force-run for discussion and stale in-progress cards", () => {
      expect(
        shouldShowForceRunAction({
          cardStatus: "discussion",
          blockedBy: JSON.stringify(["dep-1"]),
          hasRunnableAgent: true,
          isLocked: false,
          staleInProgress: false,
        }),
      ).toBe(true);

      expect(
        shouldShowForceRunAction({
          cardStatus: "in_progress",
          blockedBy: JSON.stringify(["dep-1"]),
          hasRunnableAgent: true,
          isLocked: false,
          staleInProgress: true,
        }),
      ).toBe(true);
    });

    it("hides force-run when there is no runnable agent or the card is locked", () => {
      expect(
        shouldShowForceRunAction({
          cardStatus: "ready",
          blockedBy: null,
          hasRunnableAgent: false,
          isLocked: false,
          staleInProgress: false,
        }),
      ).toBe(false);

      expect(
        shouldShowForceRunAction({
          cardStatus: "ready",
          blockedBy: null,
          hasRunnableAgent: true,
          isLocked: true,
          staleInProgress: false,
        }),
      ).toBe(false);
    });
  });

  describe("shouldSkipDirectRunAfterForceRunPrep", () => {
    it("skips the explicit run when recovering an in-progress card", () => {
      expect(
        shouldSkipDirectRunAfterForceRunPrep({
          cardStatus: "in_progress",
          currentAssigneeId: "agent-1",
          runnableAgentId: "agent-1",
        }),
      ).toBe(true);
    });

    it("skips the explicit run when reassigning a ready card to the runnable agent", () => {
      expect(
        shouldSkipDirectRunAfterForceRunPrep({
          cardStatus: "ready",
          currentAssigneeId: "agent-1",
          runnableAgentId: "agent-2",
        }),
      ).toBe(true);
    });

    it("keeps the direct run for ready cards already assigned to the runnable agent and discussion cards", () => {
      expect(
        shouldSkipDirectRunAfterForceRunPrep({
          cardStatus: "ready",
          currentAssigneeId: "agent-1",
          runnableAgentId: "agent-1",
        }),
      ).toBe(false);

      expect(
        shouldSkipDirectRunAfterForceRunPrep({
          cardStatus: "discussion",
          currentAssigneeId: "agent-1",
          runnableAgentId: "agent-2",
        }),
      ).toBe(false);
    });
  });

  describe("shouldSubmitCardCommentShortcut", () => {
    it("does not treat plain Enter as a submit shortcut", () => {
      expect(
        shouldSubmitCardCommentShortcut({
          key: "Enter",
          ctrlKey: false,
          metaKey: false,
        }),
      ).toBe(false);
    });

    it("submits on Ctrl+Enter or Cmd+Enter for card comments", () => {
      expect(
        shouldSubmitCardCommentShortcut({
          key: "Enter",
          ctrlKey: true,
          metaKey: false,
        }),
      ).toBe(true);

      expect(
        shouldSubmitCardCommentShortcut({
          key: "Enter",
          ctrlKey: false,
          metaKey: true,
        }),
      ).toBe(true);

      expect(
        shouldSubmitCardCommentShortcut({
          key: "a",
          ctrlKey: true,
          metaKey: false,
        }),
      ).toBe(false);
    });
  });

  describe("applyChecklistItemEdit", () => {
    it("renames an item with trimmed text and exits edit mode", () => {
      expect(
        applyChecklistItemEdit(checklistItems, {
          editingItemId: "item-1",
          editingText: "  Renamed item  ",
        }),
      ).toEqual({
        updatedItems: [
          { id: "item-1", text: "Renamed item", done: false },
          checklistItems[1],
        ],
        nextState: cancelChecklistItemEdit(),
      });
    });

    it("treats blank or unchanged text as cancel-only without mutating the checklist", () => {
      expect(
        applyChecklistItemEdit(checklistItems, {
          editingItemId: "item-1",
          editingText: "   ",
        }),
      ).toEqual({
        updatedItems: null,
        nextState: cancelChecklistItemEdit(),
      });

      expect(
        applyChecklistItemEdit(checklistItems, {
          editingItemId: "item-1",
          editingText: "Original title",
        }),
      ).toEqual({
        updatedItems: null,
        nextState: cancelChecklistItemEdit(),
      });
    });

    it("cancels safely when the edit state is stale or empty", () => {
      expect(
        applyChecklistItemEdit(checklistItems, {
          editingItemId: null,
          editingText: "Renamed item",
        }),
      ).toEqual({
        updatedItems: null,
        nextState: cancelChecklistItemEdit(),
      });

      expect(
        applyChecklistItemEdit(checklistItems, {
          editingItemId: "missing-item",
          editingText: "Renamed item",
        }),
      ).toEqual({
        updatedItems: null,
        nextState: cancelChecklistItemEdit(),
      });
    });
  });
});
