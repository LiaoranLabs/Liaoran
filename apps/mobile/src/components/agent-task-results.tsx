import {
  cleanFieldValue,
  formatTaskChangesHeader,
  MAX_CARD_COMMENTS,
  type GtdToolResult,
} from "@liaoran/shared/agent/tool-results";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { Text, View } from "react-native";
import { useAgents } from "../lib/use-agents";

function RunTaskUpdateCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "task_update" }>;
}) {
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      {payload.note ? (
        <View className="border-b border-border px-3 py-2">
          <Text className="text-xs leading-5 text-foreground" selectable>
            {payload.note}
          </Text>
        </View>
      ) : null}
      {payload.changes.length > 0 ? (
        payload.changes.map((c, i) => (
          <View
            key={c.field}
            className={`flex-row gap-3 px-3 py-2 ${i > 0 ? "border-t border-border" : ""}`}
          >
            <Text className="w-24 shrink-0 text-xs font-semibold uppercase text-muted-foreground">
              {c.label}
            </Text>
            <View className="flex-1">
              {c.before && c.before !== c.after ? (
                <Text className="text-xs leading-5" selectable>
                  <Text className="text-muted-foreground line-through">
                    {c.before}
                  </Text>
                  <Text className="text-muted-foreground">{"  →  "}</Text>
                  <Text className="text-foreground">{c.after}</Text>
                </Text>
              ) : (
                <Text className="text-xs leading-5 text-foreground" selectable>
                  {c.after}
                </Text>
              )}
            </View>
          </View>
        ))
      ) : (
        <View className="px-3 py-2">
          <Text className="text-xs text-muted-foreground">
            No fields changed.
          </Text>
        </View>
      )}
    </View>
  );
}

function RunTaskViewCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "task_view" }>;
}) {
  const { data: projects } = useProjects(true);
  const { data: agents } = useAgents();
  const t = payload.task;
  const fields: Array<{ label: string; value: string }> = [];
  const push = (label: string, v: string | null | undefined) => {
    const value = cleanFieldValue(v);
    if (value) fields.push({ label, value });
  };
  push("Status", t.status);
  push("Priority", t.priority);
  push("Energy", t.energyLevel);
  push("Due", t.dueDate ? t.dueDate.slice(0, 10) : null);
  push(
    "Project",
    t.projectId
      ? (projects?.find((p) => p.id === t.projectId)?.name ?? t.projectId)
      : null,
  );
  push(
    "Assignee",
    t.assigneeId
      ? (agents?.find((a) => a.id === t.assigneeId)?.name ?? t.assigneeId)
      : null,
  );
  push("Blocker", t.blockerReason);

  const shownComments = payload.comments.slice(-MAX_CARD_COMMENTS);
  const hiddenComments = payload.comments.length - shownComments.length;

  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      {fields.length > 0 ? (
        <View className="flex-row flex-wrap gap-x-4 gap-y-1.5 px-3 py-2.5">
          {fields.map((f) => (
            <View key={f.label} className="flex-row items-baseline gap-1.5">
              <Text className="text-[10px] font-medium uppercase text-muted-foreground">
                {f.label}
              </Text>
              <Text className="text-xs leading-5 text-foreground" selectable>
                {f.value}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {t.description ? (
        <View className="border-t border-border px-3 py-2">
          <Text className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
            Description
          </Text>
          <Text className="text-xs leading-5 text-foreground" selectable>
            {t.description}
          </Text>
        </View>
      ) : null}
      {payload.attachments.length > 0 ? (
        <View className="border-t border-border px-3 py-2">
          <Text className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
            Attachments ({payload.attachments.length})
          </Text>
          {payload.attachments.map((a) => (
            <Text
              key={a.id ?? a.path ?? a.uri ?? a.title}
              className="text-xs leading-5 text-foreground"
              selectable
            >
              {a.title || a.path || "(untitled)"}
              {a.path ? ` — ${a.path}` : ""}
            </Text>
          ))}
        </View>
      ) : null}
      {payload.comments.length > 0 ? (
        <View className="border-t border-border px-3 py-2">
          <Text className="mb-1.5 text-xs font-semibold uppercase text-muted-foreground">
            {payload.comments.length} comment
            {payload.comments.length > 1 ? "s" : ""}
          </Text>
          {hiddenComments > 0 ? (
            <Text className="mb-1.5 text-xs text-muted-foreground">
              + {hiddenComments} earlier comments in the task
            </Text>
          ) : null}
          <View className="gap-2">
            {shownComments.map((c) => (
              <View key={`${c.createdAt}:${c.author}:${c.text}`}>
                <Text className="text-xs text-muted-foreground">
                  {c.author} · {c.createdAt.replace("T", " ").slice(0, 16)}
                </Text>
                <Text className="text-xs leading-5 text-foreground" selectable>
                  {c.text}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function RunTasksListCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "tasks_list" }>;
}) {
  const { data: projects } = useProjects(true);
  const tasks = payload.tasks;
  const filterBits: string[] = [];
  if (payload.filters.view) filterBits.push(payload.filters.view);
  if (payload.filters.status) filterBits.push(payload.filters.status);
  const header = `${payload.total} task${payload.total === 1 ? "" : "s"}${
    filterBits.length ? ` · ${filterBits.join(" / ")}` : ""
  }${payload.total > tasks.length ? ` · showing ${tasks.length}` : ""}`;
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="border-b border-border px-3 py-1.5">
        <Text className="text-[10px] font-medium uppercase text-muted-foreground">
          {header}
        </Text>
      </View>
      {tasks.length > 0 ? (
        tasks.map((t, i) => (
          <RunTaskToolRow
            key={t.id}
            status={t.status}
            title={t.title}
            meta={runTaskToolRowMeta(projects, t)}
            topBorder={i > 0}
          />
        ))
      ) : (
        <View className="px-3 py-2">
          <Text className="text-xs text-muted-foreground">No tasks match.</Text>
        </View>
      )}
    </View>
  );
}

function RunTaskToolRow({
  status,
  title,
  meta,
  deleted,
  topBorder,
}: {
  status: string;
  title: string;
  meta: string;
  deleted?: boolean;
  topBorder: boolean;
}) {
  return (
    <View
      className={`flex-row items-center gap-2 px-3 py-1.5 ${topBorder ? "border-t border-border" : ""}`}
    >
      <Text
        className="w-14 shrink-0 text-[10px] font-medium uppercase text-muted-foreground"
        numberOfLines={1}
      >
        {status}
      </Text>
      <Text
        className={`flex-1 text-xs leading-5 ${deleted ? "text-muted-foreground line-through" : "text-foreground"}`}
        numberOfLines={1}
      >
        {title}
      </Text>
      {meta ? (
        <Text
          className="shrink-0 text-xs text-muted-foreground"
          numberOfLines={1}
        >
          {meta}
        </Text>
      ) : null}
    </View>
  );
}

function runTaskToolRowMeta(
  projects: Array<{ id: string; name: string }> | undefined,
  t: {
    projectId?: string | null;
    dueDate?: string | null;
    priority?: string | null;
  },
): string {
  return [
    t.projectId
      ? (projects?.find((p) => p.id === t.projectId)?.name ??
        t.projectId.slice(0, 8))
      : null,
    t.dueDate ? t.dueDate.slice(5, 10) : null,
    cleanFieldValue(t.priority),
  ]
    .filter(Boolean)
    .join(" · ");
}

function RunTaskChangesCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "task_changes" }>;
}) {
  const { data: projects } = useProjects(true);
  if (payload.reset) {
    return (
      <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
        <View className="border-b border-border px-3 py-1.5">
          <Text className="text-[10px] font-medium uppercase text-muted-foreground">
            {payload.resetReason === "history_reset"
              ? "Sync history reset"
              : "First incremental read"}
          </Text>
        </View>
        <View className="px-3 py-2">
          <Text className="text-xs text-muted-foreground">{payload.note}</Text>
        </View>
      </View>
    );
  }
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="border-b border-border px-3 py-1.5">
        <Text className="text-[10px] font-medium uppercase text-muted-foreground">
          {formatTaskChangesHeader(payload)}
        </Text>
      </View>
      {payload.changes.length > 0 ? (
        payload.changes.map((t, i) => (
          <RunTaskToolRow
            key={t.id}
            status={t.deleted ? "deleted" : (t.status ?? "")}
            title={t.title ?? t.id.slice(0, 8)}
            meta={runTaskToolRowMeta(projects, t)}
            deleted={t.deleted}
            topBorder={i > 0}
          />
        ))
      ) : (
        <View className="px-3 py-2">
          <Text className="text-xs text-muted-foreground">
            No changes since the last completed run.
          </Text>
        </View>
      )}
    </View>
  );
}

function RunProjectsListCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "projects_list" }>;
}) {
  const projects = payload.projects;
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="border-b border-border px-3 py-1.5">
        <Text className="text-[10px] font-medium uppercase text-muted-foreground">
          {projects.length} project{projects.length === 1 ? "" : "s"}
          {payload.includeArchived ? " · incl. archived" : ""}
        </Text>
      </View>
      {projects.length > 0 ? (
        projects.map((p, i) => (
          <View
            key={p.id}
            className={`flex-row items-center gap-2 px-3 py-1.5 ${i > 0 ? "border-t border-border" : ""}`}
          >
            <Text
              className="flex-1 text-xs leading-5 text-foreground"
              numberOfLines={1}
            >
              {p.name}
              {p.archived ? "  archived" : ""}
            </Text>
            {p.dir ? (
              <Text
                className="shrink-0 text-xs text-muted-foreground"
                numberOfLines={1}
              >
                {p.dir}
              </Text>
            ) : null}
          </View>
        ))
      ) : (
        <View className="px-3 py-2">
          <Text className="text-xs text-muted-foreground">No projects.</Text>
        </View>
      )}
    </View>
  );
}

function RunTaskCreateCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "task_create" }>;
}) {
  const fields: Array<{ label: string; value: string }> = [];
  const status = cleanFieldValue(payload.task.status);
  if (status) fields.push({ label: "Status", value: status });
  if (payload.task.parentTaskId)
    fields.push({
      label: "Parent",
      value: payload.task.parentTaskId.slice(0, 8),
    });
  if (fields.length === 0) return null;
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="flex-row flex-wrap gap-x-4 gap-y-1.5 px-3 py-2.5">
        {fields.map((f) => (
          <View key={f.label} className="flex-row items-baseline gap-1.5">
            <Text className="text-[10px] font-medium uppercase text-muted-foreground">
              {f.label}
            </Text>
            <Text className="text-xs leading-5 text-foreground">{f.value}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function RunTaskAssignCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "task_assign" }>;
}) {
  const { data: agents } = useAgents();
  const agentName =
    agents?.find((a) => a.id === payload.agentId)?.name ??
    payload.agentId.slice(0, 8);
  return (
    <View className="mt-1 rounded-md border border-border bg-muted px-3 py-2">
      <Text className="text-xs leading-5 text-foreground" selectable>
        Assigned to <Text className="font-medium">{agentName}</Text>
        <Text className="text-muted-foreground">
          {" "}
          · run {payload.agentTaskId.slice(0, 8)}
        </Text>
      </Text>
    </View>
  );
}

function RunTaskCommentCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "task_comment" }>;
}) {
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="border-b border-border px-3 py-1.5">
        <Text className="text-[10px] font-medium uppercase text-muted-foreground">
          {payload.author} · {payload.createdAt.replace("T", " ").slice(0, 16)}
        </Text>
      </View>
      <Text className="px-3 py-2 text-xs leading-5 text-foreground" selectable>
        {payload.text}
      </Text>
    </View>
  );
}

function RunProjectViewCard({
  payload,
}: {
  payload: Extract<GtdToolResult, { kind: "project_view" }>;
}) {
  const p = payload;
  const fields: Array<{ label: string; value: string }> = [];
  if (p.dir) fields.push({ label: "Dir", value: p.dir });
  fields.push({
    label: "Tasks",
    value: `${p.counts.total} · ${p.counts.open} open · ${p.counts.done} done · ${p.counts.archived} archived`,
  });
  const previewSection = (
    label: string,
    shown: Array<{ id: string; title: string; status: string }>,
    total: number,
  ) =>
    shown.length > 0 ? (
      <View className="border-t border-border py-1">
        <Text className="px-3 py-1 text-[10px] font-medium uppercase text-muted-foreground">
          {label}
          {total > shown.length
            ? ` (showing ${shown.length} of ${total})`
            : ` (${total})`}
        </Text>
        {shown.map((t) => (
          <View key={t.id} className="flex-row items-center gap-2 px-3 py-1">
            <Text
              className="w-14 shrink-0 text-[10px] font-medium uppercase text-muted-foreground"
              numberOfLines={1}
            >
              {t.status}
            </Text>
            <Text
              className="flex-1 text-xs leading-5 text-foreground"
              numberOfLines={1}
            >
              {t.title}
            </Text>
          </View>
        ))}
      </View>
    ) : null;
  return (
    <View className="mt-1 overflow-hidden rounded-md border border-border bg-muted">
      <View className="flex-row flex-wrap gap-x-4 gap-y-1.5 px-3 py-2.5">
        {fields.map((f) => (
          <View key={f.label} className="flex-row items-baseline gap-1.5">
            <Text className="text-[10px] font-medium uppercase text-muted-foreground">
              {f.label}
            </Text>
            <Text className="text-xs leading-5 text-foreground">{f.value}</Text>
          </View>
        ))}
      </View>
      {p.project.description ? (
        <View className="border-t border-border px-3 py-2">
          <Text className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
            Description
          </Text>
          <Text className="text-xs leading-5 text-foreground" selectable>
            {p.project.description}
          </Text>
        </View>
      ) : null}
      {previewSection("Open", p.openPreview, p.counts.open)}
      {previewSection("Done", p.donePreview, p.counts.done)}
      {p.attachments.length > 0 ? (
        <View className="border-t border-border px-3 py-2">
          <Text className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
            Attachments ({p.attachments.length})
          </Text>
          {p.attachments.map((a) => (
            <Text
              key={`${a.taskId}:${a.label}`}
              className="text-xs leading-5 text-foreground"
              selectable
            >
              {a.label}
              {a.taskId ? ` · task ${a.taskId.slice(0, 8)}` : ""}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function AgentTaskResults({ result }: { result: GtdToolResult }) {
  switch (result.kind) {
    case "task_update":
      return <RunTaskUpdateCard payload={result} />;
    case "task_view":
      return <RunTaskViewCard payload={result} />;
    case "tasks_list":
      return <RunTasksListCard payload={result} />;
    case "task_changes":
      return <RunTaskChangesCard payload={result} />;
    case "projects_list":
      return <RunProjectsListCard payload={result} />;
    case "task_create":
      return <RunTaskCreateCard payload={result} />;
    case "task_assign":
      return <RunTaskAssignCard payload={result} />;
    case "task_comment":
      return <RunTaskCommentCard payload={result} />;
    case "project_view":
      return <RunProjectViewCard payload={result} />;
    default:
      return null;
  }
}
