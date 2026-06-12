import { beforeEach, describe, expect, it } from "vitest";
import { useUiStore } from "./ui";

describe("task list focus request", () => {
  const readFocusId = () =>
    (useUiStore.getState() as { taskListFocusTaskId?: string | null })
      .taskListFocusTaskId ?? null;

  beforeEach(() => {
    useUiStore.setState({ taskListFocusTaskId: null } as Partial<
      ReturnType<typeof useUiStore.getState>
    >);
  });

  it("stores one requested task id and consumes it only from the matching row", () => {
    const state = useUiStore.getState() as ReturnType<
      typeof useUiStore.getState
    > & {
      taskListFocusTaskId: string | null;
      requestTaskListFocus?: (taskId: string) => void;
      consumeTaskListFocus?: (taskId: string) => boolean;
    };

    expect(typeof state.requestTaskListFocus).toBe("function");
    expect(typeof state.consumeTaskListFocus).toBe("function");

    state.requestTaskListFocus!("new-task");
    expect(readFocusId()).toBe("new-task");

    expect(state.consumeTaskListFocus!("other-task")).toBe(false);
    expect(readFocusId()).toBe("new-task");

    expect(state.consumeTaskListFocus!("new-task")).toBe(true);
    expect(readFocusId()).toBeNull();
  });
});
