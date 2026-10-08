// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocalFirstProvider } from "@liaoran/shared/hooks/use-local-first-context";
import { useTask } from "@liaoran/shared/hooks/use-tasks";
import { createLocalDb } from "@liaoran/shared/local-db/store";
import { createNodeSqliteTestAdapter } from "@liaoran/shared/local-db/node-sqlite-test-adapter";
import type { LocalFirstSyncRuntime } from "@liaoran/shared/local-db/sync-runtime";
import type { LocalDb } from "@liaoran/shared/local-db/types";
import { translate, type TranslationKey } from "@liaoran/shared/locales";
import { useUiStore } from "@/stores/ui";
import { AgentDetailPage } from "./agent-detail-page";
import { NotificationBell } from "./notification-bell";
import { TaskDetailDialog } from "./task-detail-dialog";

const state = vi.hoisted(() => ({
  locale: "en" as "en" | "zh-CN",
  run: {
    id: "old-run", agentId: "agent-1", agentName: "Agent", kind: "task",
    taskId: "44444444-4444-4444-8444-444444444444", taskTitle: "Deleted task",
    status: "completed", summary: "Previous execution", error: null,
    createdAt: "2026-07-13T00:00:00.000Z", startedAt: null,
    completedAt: "2026-07-13T00:01:00.000Z",
  },
}));
const TASK_1 = state.run.taskId;
const NOW = state.run.createdAt;

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ locale: state.locale, t: (key: TranslationKey) => translate(state.locale, key) }),
}));
vi.mock("@/api/client", () => ({ api: {} }));
vi.mock("@/lib/local-first", () => ({ localFirstClient: {} }));
vi.mock("@/hooks/use-agent-review", () => ({ useAutoAckTaskOnMount: vi.fn() }));
vi.mock("@/hooks/use-tasks", async () => ({
  useTask: (await import("@liaoran/shared/hooks/use-tasks")).useTask,
  useUpdateTask: () => ({ mutate: vi.fn() }),
  useUploadTaskAttachments: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/use-agents", () => ({
  useAgent: () => ({ data: { id: "agent-1", name: "Agent", botConfig: null } }),
  useAgentTaskDetail: () => ({ data: state.run }),
  useInfiniteAgentTasksByAgent: () => ({ data: { pages: [{ rows: [state.run], total: 1 }] } }),
  useDeleteAgentTask: () => ({ mutate: vi.fn() }),
  useEndAgentChat: () => ({ mutate: vi.fn() }),
  useStartAgentChat: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/components/agent/agent-task-log-feed", () => ({ AgentTaskLogFeed: () => <div>Transcript</div> }));
vi.mock("@/hooks/use-notifications", () => ({
  useNotifications: () => ({ data: [{
    id: "old-notification", kind: "task_reminder", taskId: state.run.taskId,
    createdAt: "2026-07-13T00:00:00.000Z", readAt: null,
    payload: { title: "Deleted task" },
  }] }),
  useDismissNotification: () => ({ mutate: vi.fn() }),
  useDismissAllNotifications: () => ({ mutate: vi.fn() }),
}));

let container: HTMLDivElement;
let root: Root;
let db: LocalDb;
const sync = {} as LocalFirstSyncRuntime;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.locale = "en";
  useUiStore.setState({ taskDetailId: null });
  db = createLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  await db.close();
  container.remove();
  useUiStore.setState({ taskDetailId: null });
  vi.unstubAllGlobals();
});

async function putTask(deletedAt: string | null) {
  await db.enqueueLocalChanges([{
    op: "put", entity: "tasks",
    row: {
      id: TASK_1,
      title: TASK_1,
      status: "inbox",
      kind: "user",
      description: null,
      priority: null,
      energyLevel: null,
      timeEstimate: null,
      isFocusedToday: null,
      dueDate: null,
      time: null,
    timezone: null,
      alarmEnabled: null,
      startDate: null,
      reviewAt: null,
      completedAt: null,
      recurrence: null,
      trigger: null,
      attachments: null,
      checklist: null,
      projectId: null,
      sectionId: null,
      parentTaskId: null,
      assigneeId: null,
      blockerReason: null,
      blockedBy: null,
      blocks: null,
      orderNums: null,
      agentLastRunId: null,
      agentLastTouchedAt: null,
      agentReviewedAt: null,
      rev: null,
      revBy: null,
      archivedAt: null,
      deletedAt,
      purgedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
  }]);
}

async function renderDetails(entry?: "notification" | "agent_task") {
  await act(() => root.render(
    <LocalFirstProvider value={{ db, sync }}>
      <MemoryRouter initialEntries={["/agent/agent-1"]}>
        {entry === "notification" && <NotificationBell />}
        {entry === "agent_task" && <Routes><Route path="/agent/:agentId" element={<AgentDetailPage />} /></Routes>}
        <TaskDetailDialog />
      </MemoryRouter>
    </LocalFirstProvider>,
  ));
}

it.each([
  ["notification", "en"], ["notification", "zh-CN"],
  ["agent_task", "en"], ["agent_task", "zh-CN"],
] as const)("shows a deleted-task notice from %s in %s and can close it", async (entry, locale) => {
  state.locale = locale;
  await putTask(NOW);
  await renderDetails(entry);
  if (entry === "notification") {
    await act(() => (container.querySelector("button") as HTMLButtonElement).click());
    const notification = [...document.querySelectorAll("button")].find((button) => button.textContent?.includes("Deleted task"));
    expect(notification).toBeDefined();
    await act(() => notification!.click());
  } else {
    const open = [...container.querySelectorAll("button")].find((button) => button.textContent === translate(locale, "agentDetail.openTask"));
    expect(open).toBeDefined();
    await act(() => open!.click());
  }

  const notice = document.querySelector('[role="dialog"] [role="status"]');
  expect(notice?.textContent).toContain(translate(locale, "task.detail.deleted.title"));
  expect(notice?.textContent).toContain(translate(locale, "task.detail.deleted.description"));
  expect(notice?.querySelector(".animate-spin")).toBeNull();
  const close = notice?.querySelector("button") as HTMLButtonElement;
  expect(close.textContent).toBe(translate(locale, "task.detail.close"));
  await act(() => close.click());
  expect(useUiStore.getState().taskDetailId).toBeNull();
});

it("shows a missing-task notice and reacts when a deletion record arrives", async () => {
  await act(() => useUiStore.getState().openTaskDetail(TASK_1));
  await renderDetails();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Task not found");
  await act(() => putTask(NOW));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Task deleted");
});

function TaskLookup() {
  const result = useTask(TASK_1);
  return <output>{JSON.stringify({ title: result.data?.title, isDeleted: result.isDeleted })}</output>;
}

it("updates the shared task lookup after deletion and restoration", async () => {
  await putTask(null);
  await act(() => root.render(<LocalFirstProvider value={{ db, sync }}><TaskLookup /></LocalFirstProvider>));
  expect(JSON.parse(container.textContent!)).toEqual({ title: TASK_1, isDeleted: false });
  await act(() => putTask(NOW));
  expect(JSON.parse(container.textContent!)).toEqual({ isDeleted: true });
  await act(() => putTask(null));
  expect(JSON.parse(container.textContent!)).toEqual({ title: TASK_1, isDeleted: false });
});
