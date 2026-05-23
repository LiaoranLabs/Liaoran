import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function read(path: string) {
  return readFileSync(join(root, path), "utf8");
}

describe("web Liaoran action surfaces", () => {
  it("new task dialog renders the badge and queues after attachments", () => {
    const source = read("src/components/task-create-dialog.tsx");
    const metaSource = read("src/components/task/meta-chip-strip.tsx");
    const fieldsStart = source.indexOf("<MetaChipStrip");
    const attachStart = source.indexOf("<AttachTaskChip", fieldsStart);
    const badgeStart = source.indexOf("<AutoLiaoranBadge", fieldsStart);
    const footerStart = source.indexOf("<DialogFooter");
    expect(fieldsStart).toBeGreaterThan(-1);
    expect(attachStart).toBeGreaterThan(fieldsStart);
    expect(badgeStart).toBeGreaterThan(-1);
    expect(attachStart).toBeLessThan(badgeStart);
    expect(footerStart).toBeGreaterThan(-1);
    expect(badgeStart).toBeLessThan(footerStart);
    expect(source).toContain(
      "const [autoLiaoran, setAutoLiaoran] = useState(false)",
    );
    expect(source).toContain("await maybeQueueAutoLiaoran(task.id)");
    expect(source.indexOf("await uploadAttachments.mutateAsync")).toBeLessThan(
      source.indexOf("await maybeQueueAutoLiaoran(task.id)"),
    );
    expect(metaSource).toContain('className="flex flex-col gap-2"');
    expect(metaSource.indexOf("{extraChips}")).toBeLessThan(
      metaSource.indexOf('kind="label"'),
    );
    expect(metaSource.indexOf('kind="label"')).toBeLessThan(
      metaSource.indexOf('kind="context"'),
    );
  });

  it("inbox quick add captures the toggle value before resetting the form", () => {
    const source = read("src/components/quick-add-bar.tsx");
    expect(source).toContain("AutoLiaoranBadge");
    expect(source.indexOf("<ParsedTokenChips")).toBeLessThan(
      source.indexOf("<AutoLiaoranBadge"),
    );
    expect(source).toContain("const shouldAutoLiaoran = autoLiaoran");
    expect(source).toContain("setAutoLiaoran(false)");
    expect(source).toContain("await autoLiaoranQueue.mutateAsync(id)");
    expect(source).toContain("return;\n      }\n      if (shouldAutoLiaoran)");
    expect(source.indexOf("return;\n      }\n      if (shouldAutoLiaoran)")).toBeGreaterThan(
      source.indexOf("Couldn't save task"),
    );
  });

  it("calendar inline add and kanban add support Auto Liaoran", () => {
    const calendar = read("src/pages/calendar.tsx");
    const kanban = read("src/components/projects/kanban-column.tsx");
    expect(calendar).toContain("AutoLiaoranBadge");
    expect(calendar).toContain("await maybeQueueAutoLiaoran(task.id)");
    expect(kanban).toContain("AutoLiaoranBadge");
    expect(kanban).toContain("await maybeQueueAutoLiaoran(task.id)");
    expect(kanban).toContain(
      "try {\n      const task = await createTask.mutateAsync",
    );
    expect(kanban).toContain(
      "useCreateTask already shows localized failure copy",
    );
  });

  it("onboarding capture can queue Auto Liaoran after create", () => {
    const source = read("src/pages/onboarding.tsx");
    expect(source).toContain("AutoLiaoranBadge");
    expect(source).toContain("await maybeQueueAutoLiaoran(task.id)");
    expect(source).toContain(
      "useCaptureTask already shows localized failure copy",
    );
    expect(source).not.toContain(
      'toast.error(err instanceof Error ? err.message : t("quickAdd.error"))',
    );
  });

  it("task detail keeps the Liaoran processor in the header", () => {
    const source = read("src/components/task-detail-dialog.tsx");
    const hookSource = read("src/hooks/use-tasks.ts");
    const headerStart = source.indexOf(
      "className={`border-b px-6 py-4 pr-14",
    );
    const taskStateStart = source.indexOf("<TaskStateRow");
    const badgeStart = source.indexOf(
      "<TaskAgentRunBadge task={task} />",
      headerStart,
    );

    expect(headerStart).toBeGreaterThan(-1);
    expect(badgeStart).toBeGreaterThan(headerStart);
    expect(badgeStart).toBeLessThan(taskStateStart);
    expect(source).not.toContain("<DialogFooter");
    expect(source).not.toContain("!isTerminalStatus(task.status) &&");
    expect(hookSource).toContain('source: "task-detail"');
  });
});
